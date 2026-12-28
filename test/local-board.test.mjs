/* Each PC's local server, its board half: the event client, the
   cache, the inbox lines by sequence, the long poll and offline, over a test
   board on 127.0.0.1. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { quietPort, tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');
process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-store-');
const { boardCall, boardJoin, boardJoinCode, boardRequest, startBoard } = await import('../lib/board-call.mjs');
const { createLocalBoard } = await import('../lib/local-board.mjs');
const { newToken } = await import('../server/api.mjs');
const { handleLocal } = await import('../lib/local-route.mjs');
const { lineFor, ownerOf, tellingsOf } = await import('../lib/local-inbox.mjs');
const { dataDir, storeRoot } = await import('../lib/node-helpers.mjs');
const { runCommand } = await import('../lib/cli-commands.mjs');
const { normDir } = await import('../lib/project-id.mjs');

/* a project folder as this PC names it: the CLI and the band read their own PC's paths,
   while a question may still carry another PC's C:/ one */
const folder = (name) => (process.platform === 'win32' ? 'C:' : '') + '/repos/' + name;

const OPTIONS = [
  { type: 'a', option: 'one file', getsYou: 'simple', costsYou: 'contention' },
  { type: 'b', option: 'a server', getsYou: 'one writer', costsYou: 'a box to run' },
];

/* a verb on the board as another PC's session or the user would call it */
const on = (b) => (name, input, body = {}) => boardRequest('POST', '/api/v1/verbs/' + name,
  { input, ...body, opts: { strict: false, inherit: false } }, { url: b.url, token: b.token });
const ask = (post, name, session) => post('register', {
  name, gist: name + '?', projectDir: folder('app'), session, blocking: false, ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS,
}, { session });

function local(b, dir, extra = {}) {
  const alerts = [];
  const retracts = [];
  const lb = createLocalBoard({
    url: b.url, token: b.token, stateDir: join(dir, 'state'), inboxDir: join(dir, 'inbox'), alert: (t) => alerts.push(t),
    retract: (id) => retracts.push(id), ...extra,
  });
  lb.alerts = alerts;
  lb.retracts = retracts;
  lb.start();
  return lb;
}

/* settled: every row the board wrote is in the cache */
async function caught(lb, b) {
  const top = b.db.prepare('SELECT coalesce(max(seq), 0) AS s FROM activity').get().s;
  const end = Date.now() + 3000;
  while (!(lb.status().loaded && lb.status().seq >= top)) {
    if (Date.now() > end) throw new Error('the cache never reached ' + top + ': ' + JSON.stringify(lb.status()));
    await lb.wait(lb.status().seq, 200);
  }
  await lb.idle();
}

/* the board's next n record reads answer 500, as a board that stumbles does: stumble(n) */
function failReads(b) {
  const srv = b.api.server;
  const [handle] = srv.listeners('request');
  let left = 0;
  srv.removeAllListeners('request');
  srv.on('request', (req, res) => {
    if (left > 0 && req.method === 'GET' && req.url.includes('/records/')) {
      left -= 1;
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'the board stumbled' }));
      return;
    }
    handle(req, res);
  });
  return (n) => { left = n; };
}

const inbox = (dir, session) => {
  try { return readFileSync(join(dir, 'inbox', session + '.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
};

test('a placement answered on another device reaches its asking session once, stops none of its later answers and stays off another track', async () => {
  const b = await startBoard({ device: 'desk' });
  const dir = tempDir('askerdo-store-');
  const lb = local(b, dir);
  const post = on(b);
  try {
    const { code } = await boardJoinCode('phone', { url: b.url, token: b.token });
    const { token } = await boardJoin(b.url, code, 'phone');
    const phone = (input) => on({ url: b.url, token })('answer', input, { user: 's-u' });
    const as = (session) => ({ session });
    const ws = await post('createRecord', { kind: 'workstream', name: 'near', description: 'd' });
    const held = await post('newTrack', { workstream: ws.id, name: 'the line', session: 's1' }, as('s1'));
    await post('newTrack', { workstream: ws.id, name: 'elsewhere', session: 's-far' }, as('s-far'));
    await post('createRecord', { name: 'build it', description: 'd', track: held.id }, as('s1'));
    const found = (name) => post('capture', { name, description: 'd', track: held.id, tier: 2, last: 'nothing needs it sooner' }, as('s1'));
    const [one, two] = [(await found('one')).asked, (await found('two')).asked];
    const plain = await ask(post, 'plain', 's1');
    const talk = (await post('show', two.id)).options.find((o) => /talk/i.test(o.option)).type;
    await caught(lb, b);
    await phone({ id: one.id, pick: 'a' });
    /* a T3 session took the track over before the asker heard the rest; a press on an older lease is refused */
    const t3 = 't3-' + 'a'.repeat(64);
    const view = await post('trackView', { track: held.key, leaseSequence: true });
    const take = (leaseSeq) => post('leasedWrite', { operation: 'takeOverPanelTrack', track: held.key, holder: view.holder.session,
      since: view.holder.since, leaseSeq, payload: { session: t3 } }, as(t3));
    await assert.rejects(take(view.leaseSeq - 1), /displayed holder/);
    await take(view.leaseSeq);
    await phone({ id: two.id, pick: talk });
    await phone({ id: two.id, pick: 'a', amend: true });
    await phone({ id: plain.id, pick: 'b' });
    await caught(lb, b);
    const told = (session) => inbox(dir, session).filter((l) => l.kind === 'answer').map((l) => [l.id, l.amended === true, l.pc]);
    assert.deepEqual(told('s1'), [[one.id, false, 'phone'], [two.id, false, 'phone'], [two.id, true, 'phone'], [plain.id, false, 'phone']]);
    assert.deepEqual(told('s-far'), []);
    assert.deepEqual(told(t3), [], 'the new holder is not told answers to questions it never asked');
    /* the tray stream: one closed alert each, the phone's to send, a correction raising none; each popup taken once */
    const ids = [one.id, two.id, plain.id];
    const closed = lb.alerts.flatMap((x) => x.questions).filter((x) => x.kind === 'closed');
    assert.deepEqual(closed.map((x) => [x.id, x.own]), ids.map((id) => [id, false]));
    assert.deepEqual(lb.retracts, ids);
    /* notes past the row's cut that open alike, answered and corrected in one second: each arrives whole, as itself */
    const long = await ask(post, 'long', 's1');
    const open = 'The reason runs on. '.repeat(12);
    const said = ['Earlier answer, given by Bob, was outdated.\n\nFirst end.', 'Earlier answer, given by Alice, used 8081.\n\n## Why\n\nSecond end.'].map((x) => open + '\n\n' + x);
    const now = new Date().toISOString();
    for (const [i, note] of said.entries()) {
      await boardRequest('POST', '/api/v1/verbs/answer', { input: { id: long.id, pick: 'ab'[i], note, amend: i > 0 }, user: 's-u', opts: { strict: false, now } }, { url: b.url, token });
    }
    await caught(lb, b);
    const flat = (x) => x.replace(/\s+/g, ' ');
    assert.deepEqual(inbox(dir, 's1').filter((l) => l.id === long.id).map((l) => flat(l.note)), said.map(flat));
    /* two more in one second that open alike: the board's rows tell them apart */
    const later = new Date(Date.parse(now) + 5000).toISOString();
    const ends = ['Third end.', 'Fourth end.'];
    for (const end of ends) {
      await boardRequest('POST', '/api/v1/verbs/answer', { input: { id: long.id, pick: 'a', note: open + end, amend: true }, user: 's-u', opts: { strict: false, now: later } }, { url: b.url, token });
    }
    await caught(lb, b);
    assert.deepEqual(inbox(dir, 's1').filter((l) => l.id === long.id).slice(2).map((l) => l.note), ends.map((end) => open + end));

    /* records at one stamp, as an older board split a replaced answer and as this one keeps a correction that quotes
       the board's line: a correction is told whole only where the rows prove its end, never with the replaced answer */
    const at = '2026-11-10T10:00:00-05:00';
    const line = 'Earlier answer, given ' + at + ' and replaced by the answer above on ' + at + ': ';
    const bob = 'Earlier answer, given by Bob, REPLACED.';
    for (const [was, paras, whole] of [[bob + ' ' + line + 'quoted', [bob, line + 'quoted'], true], ['REPLACED.', [line + 'REPLACED.'], true],
      ['REPLACED.', [line + 'REPLACED.', line + 'REPLACED.'], false]]) {
      const q = { key: 'k', session: 's1', answered: at, updated: at, answer: [open.trim(), ...paras].join('\n\n') };
      const rows = [{ seq: 1, verb: 'answer', ts: at, note: was, changes: {} }, { seq: 2, verb: 'amend', ts: at, note: open.slice(0, 197) + '...', changes: {} }];
      const told = async (more) => (await tellingsOf({ ...rows[1], kind: 'question', id: 'Q1', at, by: 'user', head: { label: 'Q1', session: 's1' } },
        { question: () => q, holder: () => null, ...more })).lines[0].line.note;
      if (whole) assert.equal(await told({ answers: () => rows }), open.trim());
      for (const more of [{}, { answers: () => { throw new Error('no board'); } }, ...(whole ? [] : [{ answers: () => rows }])]) {
        assert.match(await told(more), /cut; show Q1 --full/);
      }
    }
  } finally {
    await lb.stop();
    await b.close();
  }
});

test('late corrections from another PC between a release and its pickup, and after the old asker reconnects, reach each owner once', async () => {
  const b = await startBoard({ device: 'desk' });
  const dir = tempDir('askerdo-store-');
  let lb = local(b, dir);
  const post = on(b);
  try {
    const { code } = await boardJoinCode('phone', { url: b.url, token: b.token });
    const { token } = await boardJoin(b.url, code, 'phone');
    const phone = (input) => on({ url: b.url, token })('answer', input, { user: 's-u' });
    const as = (session) => ({ session });
    const t3 = 't3-' + 'b'.repeat(64);
    const ws = await post('createRecord', { kind: 'workstream', name: 'late', description: 'd' });
    const held = await post('newTrack', { workstream: ws.id, name: 'the line', session: 's1' }, as('s1'));
    await post('createRecord', { name: 'build it', description: 'd', track: held.id }, as('s1'));
    const plain = await post('register', { name: 'which port', gist: 'Port?', projectDir: folder('app'), session: 's1', blocking: false, track: held.id,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS }, as('s1'));
    const placed = (await post('capture', { name: 'found', description: 'd', track: held.id, tier: 2, last: 'nothing needs it sooner' }, as('s1'))).asked;
    const talk = (await post('show', placed.id)).options.find((o) => /talk/i.test(o.option)).type;
    await phone({ id: plain.id, pick: 'b' });
    await phone({ id: placed.id, pick: talk, note: 'the first word on where' });
    await post('writeHandoff', { track: held.id, focus: 'Go on.', state: 'The state.', verify: [{ path: folder('app') }], session: 's1' }, as('s1'));
    /* released, nobody holds it: the corrections come from the phone; a session that subscribed itself still hears its question */
    const watched = await post('register', { name: 'which host', gist: 'Host?', projectDir: folder('app'), session: 's1', blocking: false, track: held.id,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS }, as('s1'));
    await post('subscribe', { id: watched.id, session: t3 }, as(t3));
    await phone({ id: watched.id, pick: 'a' });
    await phone({ id: plain.id, pick: 'a', amend: true, note: 'one file after all' });
    await phone({ id: placed.id, pick: 'a', amend: true, note: 'the private reason for the place' });
    /* not settled first: this PC reads the gap's rows with the cache already showing t3 */
    await post('resumeTrack', { track: held.id, session: t3 }, as(t3));
    await phone({ id: plain.id, pick: 'b', amend: true, note: 'a server again' });
    /* neither session settles a placement question, the new holder included */
    for (const who of ['s1', t3]) await assert.rejects(post('answer', { id: placed.id, pick: 'b', amend: true }, as(who)), /only the user answers it/);
    /* and the task the released-window correction created stands */
    await assert.rejects(phone({ id: placed.id, pick: talk, amend: true }), /already created/);
    await caught(lb, b);
    /* the old asker's PC drops off and comes back; a correction after that is told once */
    const before = lb;
    await lb.stop();
    lb = local(b, dir);
    await phone({ id: plain.id, pick: 'a', amend: true, note: 'settled on one file' });
    await caught(lb, b);
    const told = (session) => inbox(dir, session).filter((l) => l.kind === 'answer').map((l) => [l.id, l.pick, l.amended === true, l.pc]);
    const [q, p] = [plain.id, placed.id];
    assert.deepEqual(told('s1'), [[q, 'b', false, 'phone'], [p, talk, false, 'phone'], [watched.id, 'a', false, 'phone'], [q, 'a', true, 'phone'], [p, 'a', true, 'phone'], [q, 'b', true, 'phone'], [q, 'a', true, 'phone']],
      'the asker hears every correction once, across the release, the pickup and its own restart');
    assert.deepEqual(told(t3), [[watched.id, 'a', false, 'phone'], [q, 'b', true, 'phone'], [q, 'a', true, 'phone']], 'the new holder hears the track question from its pickup on, however late this PC reads the gap');
    assert.ok(!inbox(dir, t3).some((l) => l.id === p || JSON.stringify(l).includes('private reason')), 'no placement answer or its note reaches the new holder');
    const show = await post('show', p);
    assert.deepEqual([show.placement.outcome, show.placement.created, show.placement.note], ['asked', inbox(dir, 's1').find((l) => l.id === p && l.amended).created.id, 'the private reason for the place']);
    /* the board's rows: two answers and four corrections, each the phone's; the tray closed each question once */
    const rows = b.db.prepare("SELECT verb, actor, pc FROM activity WHERE kind = 'question' AND verb IN ('answer', 'amend') ORDER BY seq").all();
    assert.deepEqual(rows.map((x) => [x.verb, x.actor, x.pc]), [...Array(3).fill(['answer', 'user:s-u', 'phone']), ...Array(4).fill(['amend', 'user:s-u', 'phone'])]);
    assert.deepEqual(before.alerts.flatMap((x) => x.questions).filter((x) => x.kind === 'closed').map((x) => x.id), [q, p, watched.id]);
    assert.deepEqual([before.retracts, lb.alerts, lb.retracts], [[q, p, watched.id], [], []], 'a correction raises no second alert, before the restart or after');
  } finally {
    await lb.stop();
    await b.close();
  }
});

test('a question asked and answered through the CLI lands on the board; its answer reaches the asking and subscribed sessions and an alert, not the answering one, and a task ending alerts', async () => {
  const b = await startBoard();
  const dir = tempDir('askerdo-store-');
  const lb = local(b, dir);
  /* through the CLI: the commands write the board, the local board tells the inboxes */
  const env = { ...process.env, ASKERDO_BOARD_URL: b.url, ASKERDO_BOARD_TOKEN: b.token };
  /* what a filing off the held track tells the user */
  const plain = { problem: 'the board is not wired', change: 'wire it', ifDropped: 'nothing reaches it' };
  const cli = async (argv, stdin) => {
    const r = await runCommand({ argv, cwd: dir, env, stdin });
    assert.equal(r.code, 0, argv.join(' ') + ': ' + r.stderr);
    return r;
  };
  try {
    const q = JSON.parse((await cli(['register', '--json'], JSON.stringify({
      name: 'where the board lives', gist: 'Where?', projectDir: folder('app'), session: 's1', blocking: false,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS,
    }))).stdout);
    assert.equal(b.db.prepare('SELECT status FROM records WHERE key = ?').get(q.key).status, 'open', 'the question is on the board');
    await cli(['subscribe', q.id, '--session', 's3']);
    await caught(lb, b);
    /* a letter typed after the id is pointed at --pick, never recorded as a pickless note */
    const slip = await runCommand({ argv: ['answer', q.id, 'b'], cwd: dir, env, stdin: '' });
    assert.notEqual(slip.code, 0);
    assert.match(slip.stderr, /--pick/);
    await cli(['answer', q.id, '--pick', 'b', '--note', 'one writer', '--session', 's2']);
    await caught(lb, b);
    const lines = inbox(dir, 's1');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].kind, 'answer');
    assert.equal(lines[0].id, q.id);
    assert.equal(lines[0].pick, 'b');
    assert.ok(Number.isInteger(lines[0].seq), 'the line carries its activity sequence');
    assert.deepEqual(inbox(dir, 's3').map((l) => l.id), [q.id], 'a subscribed session hears it too');
    assert.deepEqual(inbox(dir, 's2'), [], 'the session that answered is not told its own answer');
    const closed = lb.alerts.flatMap((t) => t.questions).find((t) => t.kind === 'closed');
    assert.ok(closed && closed.id === q.id && closed.status === 'answered', 'the tray hears the answer');
    assert.equal(closed.own, true, 'a row from the device of this PC is its own to send');
    /* the owner rule: the row's device, else its session's PC, else nobody sends */
    const here = { pc: 'pc1', of: new Map([['s8', 'pc2']]), ours: new Set(['s7']) };
    assert.deepEqual([ownerOf(here, 'pc1', 's8'), ownerOf(here, 'pc2', 's7'), ownerOf(here, null, 's7'), ownerOf(here, null, 's8'), ownerOf(here, null, 's9')],
      [true, false, true, false, null]);
    /* a device that runs no local server (pc3) falls back to the session's PC, so exactly one of two PCs sends */
    const two = (pc, ours) => ({ pc, of: new Map([['s7', 'pc1'], ['s8', 'pc2'], ['s6', 'pc3']]), ours: new Set(ours), servers: new Set(['pc1', 'pc2']) });
    assert.deepEqual([ownerOf(two('pc1', ['s7']), 'pc3', 's7'), ownerOf(two('pc2', ['s8']), 'pc3', 's7')], [true, false]);
    assert.deepEqual([ownerOf(two('pc1', ['s7']), 'pc3', 's6'), ownerOf(two('pc2', ['s8']), 'pc3', 's6')], [null, null], 'nobody to send it: each says so');
    /* a parked track the board woke is the destinations' track alert; a session's take is not */
    const woke = (by) => tellingsOf({ kind: 'track', verb: 'edit', id: 'TR-3', head: { label: 'TR-3' }, by, pc: 'pc1', seq: 9,
      changes: { status: ['parked', 'open'] }, note: 'unparked: T-5 done' }, { holder: () => null, owner: (pc) => pc === 'pc1' });
    assert.deepEqual((await woke('board:upkeep')).tracks, [{ cause: 'T-5 done', own: true }]);
    assert.deepEqual((await woke('session:s1')).tracks, []);
    /* a corrected answer raises no second closed alert */
    await cli(['answer', q.id, '--pick', 'a', '--amend', '--session', 's2']);
    await caught(lb, b);
    assert.equal(lb.alerts.flatMap((t) => t.questions).filter((t) => t.kind === 'closed').length, 1);
    assert.equal(lb.record(q.id), null, 'an answered question leaves the open set');
    /* answering a snoozed question raises no closed alert */
    const later = JSON.parse((await cli(['register', '--json'], JSON.stringify({
      name: 'later', gist: 'Later?', projectDir: folder('app'), session: 's1', blocking: false,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS,
    }))).stdout);
    await cli(['snooze', later.id, '--trigger', 'after the move', '--user', 's1']);
    await cli(['answer', later.id, '--pick', 'a', '--session', 's2']);
    await caught(lb, b);
    /* --user is the user's own press, told to the session as theirs */
    assert.match(lineFor(inbox(dir, 's1').find((l) => l.kind === 'snooze') || {}) || '', /by the user/);
    /* the board's own change is told as the board's, never another session's */
    assert.match(lineFor({ kind: 'task-edit', id: 'T-9', name: 'A review', by: 'board:upkeep', detail: 'status open' }), /by the board/);
    /* migration 015's blocked line reaches the holder with its note, saying where to read on what */
    const blocked = await tellingsOf({ kind: 'task', verb: 'edit', id: 'T-9', head: { label: 'T-9', inHand: 's1' }, changes: { status: ['blocked', 'open'] },
      by: 'board:migration', note: 'it was blocked, which is no stored status now: its last note says on what', seq: 1 }, { holder: () => null });
    assert.match(lineFor(blocked.lines[0].line), /blocked.*last note/);
    /* the app's close of another session's run names the app alone as who acted */
    const appClose = await tellingsOf({ kind: 'task', verb: 'run', id: 'T-9', head: { label: 'T-9', track: 'TR-1' }, by: 'session:s1', seq: 2,
      changes: { run: [1, null], worker: ['session', null], how: [null, 'closed_idle'] } }, { holder: () => 's2' });
    assert.ok(/closed by the app/.test(lineFor(appClose.lines[0].line)) && !/app by another session/.test(lineFor(appClose.lines[0].line)), lineFor(appClose.lines[0].line));
    /* a placement answer's inbox event carries the task it created, for the mod's relayed line */
    const made = { id: 'T-5', track: 'TR-1', before: ['T-1'], after: [] };
    const placed = await tellingsOf({ kind: 'question', verb: 'answer', id: 'Q7', head: { label: 'Q7', session: 's1' }, by: 'user:s9', seq: 3,
      changes: { chosen: [null, 'a'], outcome: [null, 'here'], created: [null, made] } }, { question: async () => ({ session: 's1' }), holder: () => null });
    assert.deepEqual([placed.lines[0].line.outcome, placed.lines[0].line.created], ['here', made]);
    /* pressed in the asking session, a placement answer on a track another session holds now is told to the asker alone */
    const onTrack = await tellingsOf({ kind: 'question', verb: 'answer', id: 'Q8', head: { label: 'Q8', session: 's1' }, by: 'user:s1', seq: 4,
      changes: { chosen: [null, 'a'], outcome: [null, 'here'], created: [null, made] } }, { question: async () => ({ session: 's1', track: 'TR-1', labels: ['placement'] }), holder: () => 's2' });
    assert.deepEqual(onTrack.lines.map((l) => l.session), ['s1']);
    assert.equal(inbox(dir, 's1').at(-1).id, later.id, 'the asker still hears the answer');
    assert.ok(!lb.alerts.flatMap((t) => t.questions).some((t) => t.kind === 'closed' && t.id === later.id), 'no closed alert from snoozed');
    /* the user's press in a session on this PC draws no tray popup (the mod toasted it); a web answer does */
    const post = on(b);
    const pressed = await ask(post, 'pressed on the band', 's1');
    const web = await ask(post, 'answered on the web', 's1');
    const gone = await ask(post, 'dropped with a long reason', 's1');
    /* a note past the row's cut, whose cut trims a space to 199 characters, reaches the asker whole */
    const long = 'Build it.\n\n' + 'a'.repeat(186) + ' and tell me what you think first.';
    await lb.call('answer', { input: { id: pressed.id, pick: 'a', note: long }, user: 's4' });
    await post('answer', { id: web.id, pick: 'a' }, { user: true });
    await post('drop', { id: gone.id, note: long }, { user: true });
    await caught(lb, b);
    const told = inbox(dir, 's1').find((l) => l.kind === 'answer' && l.id === pressed.id);
    assert.ok(told && told.note.endsWith('what you think first.') && told.note.startsWith('Build it.'), JSON.stringify(told));
    const why = inbox(dir, 's1').find((l) => l.kind === 'drop' && l.id === gone.id);
    assert.ok(why && why.note.endsWith('what you think first.'), 'a drop\'s reason arrives whole: ' + JSON.stringify(why));
    const popped = lb.alerts.flatMap((t) => t.questions).filter((t) => t.kind === 'closed').map((t) => t.id);
    assert.ok(!popped.includes(pressed.id), 'a press through a session here pops nothing');
    assert.ok(popped.includes(web.id), 'a web answer still pops up');
    /* every settled question takes its popup cards, a press here and a snooze included */
    for (const id of [q.id, later.id, pressed.id, web.id]) assert.ok(lb.retracts.includes(id), id + ' is retracted');
    /* a note on a task reaches the board's journal; activity's newest row is the mod's change marker */
    const t = JSON.parse((await cli(['task', 'create', '--json'], JSON.stringify({ name: 'wire the board', description: 'd', wake: '2099-01-01', ...plain }))).stdout);
    await cli(['note', t.id, '--body', 'noted from the CLI', '--session', 's1']);
    assert.ok(b.db.prepare('SELECT body FROM notes WHERE record = ?').all(t.key).some((n) => n.body.includes('noted from the CLI')));
    const top = JSON.parse((await cli(['activity', '--limit', '1', '--json'])).stdout).lines[0];
    assert.equal(top.at, String(b.db.prepare('SELECT max(seq) AS s FROM activity').get().s));
    assert.equal(top.id, t.id);
    /* a session ending a task raises its alert; the same ending made by hand raises none */
    const t2 = JSON.parse((await cli(['task', 'create', '--json'], JSON.stringify({ name: 'by hand', description: 'd', wake: '2099-01-01', ...plain }))).stdout);
    /* in a session's shell a filing is that session's; a payload or flag naming another is refused */
    const shell = { ...env, CLAUDE_CODE_SESSION_ID: 's1' };
    const filed = (more, flags = []) => runCommand({ argv: ['task', 'create', ...flags, '--json'], cwd: dir, env: shell, stdin: JSON.stringify({ name: 'shell', description: 'd', wake: '2099-01-01', ...plain, ...more }) });
    for (const r of [await filed({ session: 's9' }), await filed({}, ['--session', 's9']), await filed({}, ['--session', 's9', '--user', 's1'])]) assert.ok(r.code !== 0 && r.stderr.includes('s9'), r.stderr);
    const own = await filed({ session: 's1', unplaced: 'no plan reaches it yet' });
    assert.equal(own.code, 0, own.stderr);
    /* a tier 2 capture from the CLI files at the real place its --before names */
    const run = async (argv) => { const r = await runCommand({ argv: [...argv, '--json'], cwd: dir, env: shell, stdin: '' }); assert.equal(r.code, 0, r.stderr); return JSON.parse(r.stdout); };
    const ws = b.db.prepare("SELECT label FROM records WHERE kind = 'workstream'").get().label;
    const line = await run(['track', 'new', '--workstream', ws, '--name', 'held', '--session', 's1']);
    const first = await run(['track', 'capture', '--tier', '2', '--track', line.id, '--name', 'first']);
    const found = await run(['track', 'capture', '--tier', '2', '--track', line.id, '--name', 'found', '--before', first.id]);
    assert.ok(b.db.prepare('SELECT 1 FROM depends WHERE task = ? AND "on" = ?').get(first.key, found.key), 'the task --before names waits on it');
    await cli(['task', 'edit', t2.id, '--status', 'dropped']);
    await cli(['task', 'edit', t.id, '--status', 'done', '--session', 's1']);
    await caught(lb, b);
    const ended = lb.alerts.flatMap((x) => x.work).find((w) => w.id === t.id);
    assert.equal(ended && ended.ending, 'done', 'the tray hears the task end');
    assert.ok(!lb.alerts.flatMap((x) => x.work).some((w) => w.id === t2.id), 'an ending made by hand is not news');
    /* a rename re-keys the project in one row; the cache reads it again whole and this PC's map follows */
    const box = b.db.prepare("SELECT key FROM records WHERE kind = 'workstream' AND json_extract(fields, '$.projectRepos[0]') = ?").get(normDir(folder('app'))).key;
    const file = join(dataDir(env), 'local', 'projects.json');
    mkdirSync(join(dataDir(env), 'local'), { recursive: true });
    writeFileSync(file, JSON.stringify({ [normDir(folder('app'))]: folder('app') }));
    await cli(['projects', 'rename', normDir(folder('app')), 'github.com/example/app']);
    await caught(lb, b);
    assert.deepEqual(lb.cache.workstreams.get(box).projectRepos, ['github.com/example/app']);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { 'github.com/example/app': folder('app') });
  } finally { await lb.stop(); await b.close(); }
});

test('a restart resumes from the saved cursor and writes each inbox line once', async () => {
  const b = await startBoard();
  const dir = tempDir('askerdo-store-');
  const post = on(b);
  let lb = local(b, dir);
  const q1 = await ask(post, 'first', 's1');
  const q2 = await ask(post, 'second', 's1');
  const q3 = await ask(post, 'third', 's1');
  await caught(lb, b);
  await post('answer', { id: q1.id, pick: 'a' }, { user: true });
  await caught(lb, b);
  await lb.stop();

  /* the crash window: the line for the last row landed, the cursor did not move */
  const cursorFile = join(dir, 'state', 'cursor.json');
  const c = JSON.parse(readFileSync(cursorFile, 'utf8'));
  writeFileSync(cursorFile, JSON.stringify({ ...c, seq: c.seq - 1 }));
  /* while this PC is down, the user answers and drops on another */
  await post('answer', { id: q2.id, pick: 'b', note: 'later' }, { user: true });
  await post('drop', { id: q3.id, note: 'moot' }, { user: true });

  lb = local(b, dir);
  try {
    await caught(lb, b);
    const told = () => inbox(dir, 's1').map((l) => l.id + ' ' + l.kind);
    assert.deepEqual(told(), [q1.id + ' answer', q2.id + ' answer', q3.id + ' drop']);
    const seqs = inbox(dir, 's1').map((l) => l.seq);
    assert.equal(new Set(seqs).size, seqs.length, 'no sequence is told twice');
    assert.deepEqual(lb.alerts, [], 'a restart replays no alerts');
    assert.ok(lb.retracts.includes(q3.id), 'a catch-up still takes the cards of a settled question');
    await lb.stop();
    lb = local(b, dir);
    await caught(lb, b);
    assert.deepEqual(told(), [q1.id + ' answer', q2.id + ' answer', q3.id + ' drop'], 'a second restart tells nothing again');

    /* the board restored from an older copy: this PC's cursor is ahead of it */
    await lb.stop();
    const ahead = b.db.prepare('SELECT max(seq) AS s FROM activity').get().s + 40;
    writeFileSync(cursorFile, JSON.stringify({ ...c, seq: ahead }));
    lb = local(b, dir);
    await caught(lb, b);
    assert.equal((await lb.wait(ahead, 5000)).changed, true, 'a poll from before the restore is answered');
    const q4 = await ask(post, 'fourth', 's1');
    await caught(lb, b);
    assert.ok(lb.record(q4.id), 'a question asked after the restore reaches the cache');
    await post('answer', { id: q4.id, pick: 'b' }, { user: true });
    await caught(lb, b);
    assert.equal(told().at(-1), q4.id + ' answer', 'and its answer reaches the inbox');
    assert.ok(lb.status().seq < ahead, 'the status seq follows the board');

    /* this PC rejoins under a new device name: a session still waiting under the old one is still this PC's */
    const q5 = await ask(post, 'fifth', 's1');
    await caught(lb, b);
    await lb.stop();
    await post('answer', { id: q5.id, pick: 'a' }, { user: true });
    lb = local({ url: b.url, token: newToken(b.db, 'renamed').token }, dir);
    await caught(lb, b);
    assert.equal(told().at(-1), q5.id + ' answer');
  } finally { await lb.stop(); await b.close(); }
});

/* the local route as the mod reaches it: a real socket under <secret>/local/ */
async function route(lb, timing) {
  const srv = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path.startsWith('/s/local/')) return handleLocal(lb, req, res, path.slice(9), timing);
    res.writeHead(404).end();
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + srv.address().port + '/s/local/';
  const call = (method, path, body) => new Promise((ok, fail) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const req = request(base + path, { method, headers: text ? { 'content-type': 'application/json' } : {} }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => ok({ status: res.statusCode, body: JSON.parse(s) }));
    });
    req.on('error', fail);
    req.end(text || undefined);
  });
  return { base, call, close: () => new Promise((ok) => { srv.closeAllConnections(); srv.close(ok); }) };
}

test('a change on the board answers a held long poll; the CLI\'s boardCall goes through the local route', async () => {
  const b = await startBoard();
  const dir = tempDir('askerdo-store-');
  const lb = local(b, dir);
  const seen = [];
  const r = await route(lb, (verb) => seen.push(verb));
  try {
    await caught(lb, b);
    const ws = await on(b)('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' });
    await caught(lb, b);
    const at = lb.status().seq;
    const held = r.call('GET', 'wait?after=' + at + '&ms=5000');
    let answered = false;
    held.then(() => { answered = true; });
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(answered, false, 'nothing changed, so the poll is held');

    /* the PC default: boardCall reaches the board through this PC's local server */
    process.env.ASKERDO_BOARD_URL = b.url;
    process.env.ASKERDO_BOARD_TOKEN = b.token;
    const boardDir = join(storeRoot(), 'board');
    mkdirSync(boardDir, { recursive: true });
    writeFileSync(join(boardDir, 'local.json'), JSON.stringify({ board: b.url, url: r.base.replace(/\/$/, '') }));
    const t = await boardCall('newTrack', { name: 'Line', workstream: ws.id }, { session: 's1' });
    assert.ok(seen.includes('newTrack'), 'the write went through the local route');
    /* a command the local server answered links through its signed root */
    const reg = await runCommand({ argv: ['register', '--json'], cwd: dir, env: process.env, stdin: JSON.stringify({
      name: 'via the route', gist: 'Route?', projectDir: folder('app'), session: 's1', blocking: false, ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS,
    }) });
    assert.ok(JSON.parse(reg.stdout).boardUrl.startsWith(r.base.replace(/local\/$/, 'r/')), reg.stderr);

    const w = (await held).body.result;
    assert.ok(w.changed && w.seq > at, 'the held poll answers once the change is in the cache');
    const task = await boardCall('capture', { track: t.id, name: 'First' }, { session: 's1' });
    await caught(lb, b);
    const g = (await r.call('GET', 'graph/' + ws.id)).body.result;
    assert.equal(g.view.tracks[0].id, t.id, 'the workstream view in the cache carries the new track');
    assert.ok(g.view.tracks[0].tasks.some((x) => x.id === task.id) && g.picture && g.picture.workstream === ws.id, 'and its picture, as the band carries it');
    assert.equal((await r.call('GET', 'graph/' + ws.id + '?picture=0')).body.result.view.tracks[0].id, t.id, 'the view alone, for a shelf card');
    /* a never-held track is on the shelf at its first ready task, with no track or handoff event between */
    const nobody = await on(b)('newTrack', { name: 'Untaken', workstream: ws.id });
    await caught(lb, b);
    await on(b)('capture', { track: nobody.id, name: 'Its first' });
    await caught(lb, b);
    const untaken = (await r.call('GET', 'band?session=s1')).body.result;
    assert.ok(untaken.shelf.some((row) => row.track === nobody.id && row.ready === 1), 'the new track is on the shelf: ' + JSON.stringify(untaken.shelf));
    /* the mod's band read carries the shelf, so a parked or waiting line needs no other read */
    await boardCall('parkTrack', { track: t.id, reason: 'later' }, { session: 's1' });
    await caught(lb, b);
    const band = (await r.call('GET', 'band?session=s1')).body.result;
    assert.ok(band.shelf.some((row) => row.track === t.id && row.state === 'parked'), 'the parked track is on the band\'s shelf');
    // A scan is a write. Only retry the read when the board fails just after that write.
    const triggers = () => runCommand({ argv: ['proc', 'triggers', '--project', dir, '--json'], cwd: dir, env: process.env });
    const first = await triggers();
    assert.equal(first.code, 0, first.stderr);
    await caught(lb, b);
    const ids = result => JSON.parse(result.stdout).map(card => card.id).sort();
    assert.ok(ids(first).length);
    const srv = b.api.server;
    const [handle] = srv.listeners('request');
    let failures = 0;
    srv.removeListener('request', handle);
    srv.on('request', (req, res) => {
      if (!req.url.endsWith('/triggerCards')) return handle(req, res);
      failures++;
      res.writeHead(503).end(JSON.stringify({ error: 'temporarily unavailable' }));
    });
    seen.length = 0;
    const recovered = await triggers();
    assert.equal(failures, 1);
    assert.equal(recovered.code, 0, recovered.stderr);
    assert.deepEqual(ids(recovered), ids(first));
    assert.deepEqual(seen.filter(v => v === 'scanProject' || v === 'triggerCards'), ['scanProject', 'triggerCards']);
  } finally {
    delete process.env.ASKERDO_BOARD_URL;
    delete process.env.ASKERDO_BOARD_TOKEN;
    await r.close(); await lb.stop(); await b.close();
  }
});

test('a question asked from a repo is in that folder\'s band whole after a fresh fill; with the board down, reads come back stale, the band says why and a write fails plainly', async () => {
  /* a quiet port: once the board closes, nothing else takes it */
  const b = await startBoard({ port: await quietPort() });
  const stumble = failReads(b);
  const dir = tempDir('askerdo-store-');
  /* a real checkout with a remote, registered through the CLI, before this PC's cache fills */
  const repo = join(dir, 'app');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/app.git']);
  const env = { ...process.env, ASKERDO_BOARD_URL: b.url, ASKERDO_BOARD_TOKEN: b.token };
  const reg = await runCommand({ argv: ['register', '--json'], cwd: repo, env, stdin: JSON.stringify({
    name: 'still open', gist: 'Open?', projectDir: repo, session: 's1', blocking: false, stakes: '**Cost:** one box', ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS,
  }) });
  assert.equal(reg.code, 0, reg.stderr);
  /* two from elsewhere: another session's in this repo, another project's */
  const near = await runCommand({ argv: ['register', '--json'], cwd: repo, env, stdin: JSON.stringify({
    name: 'next door', gist: 'Near?', projectDir: repo, session: 's2', blocking: false, ask: 'One (a) or two (b)?', options: OPTIONS }) });
  assert.equal(near.code, 0, near.stderr);
  await on(b)('register', { name: 'from tides', gist: 'Far?', projectDir: 'C:/repos/tides', session: 's2', blocking: false, ask: 'One (a) or two (b)?', options: OPTIONS }, { session: 's2' });
  /* a snoozed one is asleep, in no open count */
  const nap = await on(b)('register', { name: 'asleep in tides', gist: 'Later?', projectDir: 'C:/repos/tides', session: 's2', blocking: true, ask: 'One (a) or two (b)?', options: OPTIONS }, { session: 's2' });
  await on(b)('snooze', { id: nap.id, until: '2099-01-02', trigger: 'the move lands' }, { session: 's2' });
  /* the alert runs after the register row's record read, so a snooze sent from it lands in the same burst after that read */
  let napNow = null;
  let live = true;
  const lb = local(b, dir, { alert: async (t) => { if (napNow) await napNow(t); } });
  const r = await route(lb);
  try {
    await caught(lb, b);
    const first = (await r.call('GET', 'band?session=s1&project=' + encodeURIComponent(repo))).body.result;
    assert.equal(first.model.total, 1, 'the band scopes by the shared name register wrote');
    assert.deepEqual(first.scope, { repo: 'github.com/acme/app', name: 'app' });
    /* another project's row names it; this PC is the device the board knows it by, from the first band */
    assert.deepEqual(first.elsewhere.questions.map((x) => [x.name, x.project]), [['next door', undefined], ['from tides', 'tides']]);
    assert.deepEqual([first.elsewhere.blocking, first.elsewhere.waiting], [0, 2]);
    assert.deepEqual(first.asleep.map((x) => [x.name, x.project]), [['asleep in tides', 'tides']]);
    assert.match(first.asleep[0].wake, /Jan 2.* or .*the move lands/);
    /* registered and snoozed back to back while live, the burst's later row is not answered from the earlier read */
    const snoozed = new Promise((ok) => {
      napNow = async (t) => {
        const q = t.questions.find((x) => x.name === 'snoozed at once');
        if (!q) return;
        napNow = null;
        /* the queue's tail moves only when a row joins it, so this row ends with the snooze row queued behind it */
        const tail = lb.idle();
        await on(b)('snooze', { id: q.id, until: '2099-01-02' }, { session: 's2' });
        for (const end = Date.now() + 3000; lb.idle() === tail;) {
          if (Date.now() > end) throw new Error('the snooze row never reached the queue');
          await new Promise((w) => setTimeout(w, 5));
        }
        ok();
      };
    });
    const quick = await on(b)('register', { name: 'snoozed at once', gist: 'Now?', projectDir: 'C:/repos/tides', session: 's2', blocking: true, ask: 'One (a) or two (b)?', options: OPTIONS }, { session: 's2' });
    await snoozed;
    await caught(lb, b);
    const nap2 = (await r.call('GET', 'band?session=s1&project=' + encodeURIComponent(repo))).body.result;
    assert.ok(nap2.asleep.some((x) => x.id === quick.id), 'asleep: ' + JSON.stringify(nap2.asleep));
    assert.deepEqual([nap2.elsewhere.blocking, nap2.elsewhere.waiting, lb.tray().blocking], [0, 2, 0]);
    assert.equal(lb.tray().asleep, 2);
    /* a record read the board fails is no record gone: the question stays and is read again */
    const far = nap2.elsewhere.questions.find((x) => x.name === 'from tides');
    stumble(1);
    await on(b)('snooze', { id: far.id, until: '2099-01-03' }, { session: 's2' });
    await caught(lb, b);
    const nap3 = (await r.call('GET', 'band?session=s1&project=' + encodeURIComponent(repo))).body.result;
    assert.ok(nap3.asleep.some((x) => x.id === far.id), 'asleep: ' + JSON.stringify(nap3.asleep));
    assert.deepEqual([nap3.elsewhere.waiting, lb.tray().asleep], [1, 3]);
    assert.equal(first.here.pc, 'test');
    /* the cached question keeps show's shape, the board link and who asked; this project's own names no project */
    const q = first.questions[0];
    assert.deepEqual([q.pick, q.asker, q.boardUrl.endsWith(q.key), q.project], ['b', 's1', true, undefined]);
    assert.ok(q.stakes, 'the stakes survive a fresh fill');
    /* a refusal the board gave keeps its reason; a network failure reads offline alone */
    const stranger = local({ url: b.url, token: 'not-a-token' }, tempDir('askerdo-store-'));
    try {
      await stranger.wait(stranger.status().seq, 3000);
      assert.match((await stranger.band()).board, /token/, 'the board\'s own refusal');
    } finally { await stranger.stop(); }
    /* online, a verb's own result is no read from the cache, so the envelope says no stale */
    const ws = await on(b)('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' });
    const t = await on(b)('newTrack', { name: 'Line', workstream: ws.id });
    const up = await r.call('POST', 'verbs/trackSummary', { input: { track: t.id } });
    assert.deepEqual([up.body.result.now, up.body.stale], [[], undefined]);
    await caught(lb, b);
    await b.close();
    live = false;
    await lb.wait(lb.status().seq, 3000);
    const band = (await r.call('GET', 'band?session=s1&project=' + encodeURIComponent(repo))).body.result;
    assert.equal(band.offline, true);
    assert.ok(!band.board.includes(new URL(b.url).host) && !/E[A-Z]{4,}/.test(band.board), 'no address or error code: ' + band.board);
    assert.equal(band.model.total, 1, 'the band still draws from the cache');
    assert.equal(band.questions[0].boardUrl, undefined, 'seams S37: offline the card carries no link out');
    const rd = await r.call('POST', 'verbs/profileList', { input: {} });
    assert.equal(rd.status, 200);
    assert.equal(rd.body.stale, true, 'a cached read is marked stale');
    const wr = await r.call('POST', 'verbs/createRecord', { input: { kind: 'task', name: 'x' } });
    assert.equal(wr.status, 503);
    assert.match(wr.body.error, /offline/, 'the write fails with a plain message and nothing is queued');
    assert.ok(!/E[A-Z]{4,}/.test(wr.body.error), 'the write refusal carries no error code either: ' + wr.body.error);
  } finally { await r.close(); await lb.stop(); if (live) await b.close(); }
});

test('an answer reaches the session holding the question\'s track, and gates added to a blocker reach the gated task\'s holder', async () => {
  const b = await startBoard();
  const dir = tempDir('askerdo-store-');
  const lb = local(b, dir);
  const post = on(b);
  try {
    const ws = await post('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' });
    /* h1 holds the track (a resumed leg is a new session on the same track) */
    const task = await post('createRecord', { kind: 'task', name: 'wire it', description: 'd', workstream: ws.id, wake: '2099-01-01' });
    const tr = await post('newTrack', { name: 'Line', workstream: ws.id, tasks: [task.id] }, { session: 'h1' });
    await post('upkeepSwitch', { on: true });
    await post('editRecord', { id: task.id, inHand: true }, { session: 'h2' });
    const q = await post('register', {
      name: 'which port', gist: 'Port?', projectDir: folder('app'), session: 's1', blocking: true, workstream: ws.id, track: tr.id,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS,
    }, { session: 's1' });
    await caught(lb, b);
    await post('editQuestion', { id: q.id, addGate: [task.id] }, { user: true });
    await caught(lb, b);
    /* the board starts the task for h2, and h2 is not told its own change back */
    assert.ok(!inbox(dir, 'h2').some((l) => l.id === task.id), 'h2 hears nothing of taking it in hand');
    const gated = inbox(dir, 'h2').find((l) => l.id === q.id);
    assert.ok(gated && gated.kind === 'question-edit' && gated.detail.includes(task.id), 'T-5: the gated task\'s holder hears the new blocker');
    /* an open question reworded to blocking reaches the holder of the task it gates */
    const later = { name: 'which host', gist: 'Host?', projectDir: folder('app'), session: 's1', blocking: false, workstream: ws.id, track: tr.id,
      gates: [task.id], ask: 'Here (a) or there (b, my pick)?', pick: 'b', options: OPTIONS };
    const q2 = await post('register', later, { session: 's1' });
    await caught(lb, b);
    assert.ok(!inbox(dir, 'h2').some((l) => l.id === q2.id), 'a question that does not block tells no holder');
    await post('editQuestion', { id: q2.id, payload: { ...later, blocking: true } }, { session: 's1' });
    await caught(lb, b);
    assert.ok(inbox(dir, 'h2').some((l) => l.id === q2.id && l.kind === 'question-edit' && l.detail.includes(task.id)), 'the gated task\'s holder hears it blocks now');
    await post('answer', { id: q2.id, pick: 'a' }, { user: 'p2' });
    await post('answer', { id: q.id, pick: 'a' }, { user: 'p2' });
    await caught(lb, b);
    assert.ok(inbox(dir, 'h1').some((l) => l.id === q.id && l.kind === 'answer'), 'the track holder hears the answer');
    /* the note the answer writes on the gated task reaches its holder, not a session the answer itself reached */
    const gateNote = (s) => inbox(dir, s).some((l) => l.kind === 'task-note' && String(l.detail).startsWith(q.id + ' ('));
    assert.deepEqual([gateNote('h2'), gateNote('h1')], [true, false]);
    assert.deepEqual(inbox(dir, 'p2'), [], 'pressed in a session that does not own it, the answer is not told there');
    /* a task taken over: the session that had it in hand hears it */
    await post('taskUpdate', { id: task.id, inHand: true, takeOver: true }, { session: 'h3' });
    await caught(lb, b);
    assert.ok(inbox(dir, 'h2').some((l) => l.id === task.id && /taken over/.test(l.detail)), 'the old holder hears the take-over');
    /* a let-go reaches the line's holder as a let-go, from the run's line */
    await post('taskUpdate', { id: task.id, letGo: true }, { session: 'h3' });
    await caught(lb, b);
    const lines = inbox(dir, 'h1').filter((l) => l.id === task.id);
    assert.ok(lines.some((l) => /let go/.test(l.detail)), JSON.stringify(lines));
    /* a note on the track by another session reaches the session holding it */
    await post('noteRecord', { id: tr.id, text: 'The API moved to v2.' }, { session: 'h4' });
    await caught(lb, b);
    assert.ok(inbox(dir, 'h1').some((l) => l.id === tr.id && l.kind === 'track-note' && /v2/.test(l.detail)), 'the track holder hears the note');
    /* a note past the row's cut, and the line's, reaches the holder whole */
    const long = 'Handoff weight.\n\n' + 'step '.repeat(150) + 'the last word';
    await post('noteRecord', { id: tr.id, text: long }, { session: 'h4' });
    await caught(lb, b);
    const whole = inbox(dir, 'h1').filter((l) => l.kind === 'track-note').at(-1);
    assert.ok(whole.detail.endsWith('the last word') && lineFor(whole).includes('step '.repeat(150) + 'the last word'), JSON.stringify(whole).slice(-200));
    /* a note on a task reaches its holder and its track's holder, never its author */
    await post('taskUpdate', { id: task.id, inHand: true }, { session: 'h5' });
    await post('noteRecord', { id: task.id, text: 'Use the v2 route.' }, { session: 'h4' });
    await caught(lb, b);
    /* the line names the PC the note came from, which the band says */
    const heard = (s) => inbox(dir, s).some((l) => l.id === task.id && l.kind === 'task-note' && /v2 route/.test(lineFor(l)) && l.pc === 'test');
    assert.deepEqual([heard('h5'), heard('h1'), heard('h4')], [true, true, false]);
    /* the relayed line the model reads names the sender's PC as the band does; a line from before the PC was stored reads on */
    const relayed = inbox(dir, 'h5').find((l) => l.id === task.id && l.kind === 'task-note');
    const onPc = (l, here) => / on test\b/.test(lineFor(l, here));
    assert.deepEqual([onPc(relayed, 'other-pc'), onPc(relayed, 'test'), onPc({ ...relayed, pc: undefined }, 'other-pc')], [true, false, false]);
    /* work the user's words put on a held track, then an undo: its holder hears it come and go */
    const other = await post('newTrack', { workstream: ws.id, name: 'the asking line', session: 'h6' }, { session: 'h6' });
    const asked = (await post('capture', { name: 'stray', description: 'd', track: tr.id, whyElsewhere: 'it belongs there' }, { session: 'h6' })).asked;
    await post('answer', { id: asked.id, pick: 'a' }, { user: 'h6' });
    await post('undoSaved', { id: asked.id, session: 'h6' }, { session: 'h6' });
    await caught(lb, b);
    const stray = inbox(dir, 'h1').filter((l) => l.name === 'stray' && l.kind === 'task-note').map((l) => l.detail);
    assert.equal(stray.length, 2, JSON.stringify([other.id, stray]));
    assert.match(stray[1], /took back/);
    /* an amend to a ruling on the task tells its holder the clause it adds, never its author */
    const d = await post('decide', { title: 'Routes first', tasks: [task.id], global: true }, { session: 'h4' });
    await post('amendKnowledge', { id: d.id, body: 'Only the v2 routes.' }, { session: 'h4' });
    await caught(lb, b);
    const amended = (s) => inbox(dir, s).some((l) => l.id === d.id && /Only the v2 routes/.test(lineFor(l) || ''));
    assert.deepEqual([amended('h5'), amended('h4')], [true, false]);
    /* an edit that moves the stamp back to an earlier amend (an undo) tells no amend */
    const rec = { type: 'decision', tracks: ['TR-1'], sections: { Body: 'Routes.\n\nAmended 2026-11-01 by s1: first.' } };
    const edited = (stamps) => tellingsOf({ kind: 'knowledge', verb: 'edit', id: 'K-1', head: { label: 'K-1' }, by: 'session:s1', seq: 4, changes: { amended: stamps } },
      { question: async () => rec, holder: () => 's2' }).then((t) => t.lines.length);
    assert.deepEqual(await Promise.all([edited(['2026-11-01T10:00:00Z', '2026-11-02T10:00:00Z']), edited(['2026-11-02T10:00:00Z', '2026-11-01T10:00:00Z'])]), [1, 0]);
    /* the band carries an override's row; its Allow, pressed in another session, reaches the asking one once */
    const k = await post('createKnowledge', { type: 'gotcha', title: 'The port', body: 'The port is 1748.', global: true, session: 'a1' }, { session: 'a1' });
    await post('readRecord', { id: k.id, session: 's2' });
    const req = await post('overrideRequest', { kind: 'fix', items: [{ record: k.id, body: 'The port is 17480.' }], reason: 'an import wrote it wrong', summary: 'Fix the port', session: 'a1' }, { session: 'a1' });
    await caught(lb, b);
    const row = (await lb.band({ session: 'a1' })).model.calls.find((c) => c.kind === 'override');
    assert.deepEqual([row.mine, row.presses.map((p) => p.label), row.url.endsWith('/override/' + req.request)], [true, ['Fix', 'Keep'], true]);
    /* the press names its act: another act's word applies nothing */
    await assert.rejects(post('overrideDecide', { request: req.request, decision: 'withdraw' }, { user: 'p1' }), /is a fix/);
    await post(row.presses[0].verb, row.presses[0].input, { user: 'p1' });
    await caught(lb, b);
    const told = inbox(dir, 'a1').filter((l) => l.kind === 'override');
    assert.deepEqual(told.map((l) => [l.decided, l.records]), [['allow', [k.id]]], 'the asking session hears it once, naming the record');
    assert.match(lineFor(told[0]), /was fixed/);
    assert.deepEqual(inbox(dir, 'p1'), [], 'the session it was pressed in did not ask it');
    assert.equal(((await lb.band({ session: 'a1' })).model || {}).calls, undefined, 'decided, the row leaves the band');
    /* an Allow refused as changed since asked reaches the asking session too */
    const k2 = await post('createKnowledge', { type: 'gotcha', title: 'The host', body: 'The host is box1.', global: true, session: 'a1' }, { session: 'a1' });
    await post('readRecord', { id: k2.id, session: 's2' });
    const req2 = await post('overrideRequest', { kind: 'fix', items: [{ record: k2.id, body: 'The host is box2.' }], reason: 'an import wrote it wrong', summary: 'Fix the host', session: 'a1' }, { session: 'a1' });
    await post('amendKnowledge', { id: k2.id, body: 'Seen on box3 too.' }, { session: 'a1' });
    await assert.rejects(post('overrideDecide', { request: req2.request, decision: 'allow' }, { user: 'p1' }), /changed since asked/);
    await caught(lb, b);
    const changed = inbox(dir, 'a1').filter((l) => l.kind === 'override' && l.decided === 'changed');
    assert.deepEqual(changed.map((l) => l.records), [[k2.id]], 'the asking session hears the refusal');
    assert.match(lineFor(changed[0]), /changed since asked/);
  } finally { await lb.stop(); await b.close(); }
});
