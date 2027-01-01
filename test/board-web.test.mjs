/* The board's web views over a real socket on 127.0.0.1: a page by
   an old label, the drawn pages and the task page, and the page's long poll answered by a write. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');
const { boardCall, boardLoginLink, boardRequest, startBoard } = await import('../lib/board-call.mjs');
const w = await import('../server/verbs/work.mjs');
const t = await import('../server/verbs/tracks.mjs');
const q = await import('../server/verbs/questions.mjs');
const { lineWords } = await import('../server/web/draw.mjs');
const o = await import('../server/verbs/override.mjs');
const pf = await import('../server/verbs/profiles.mjs');
const { writeHandoff } = await import('../server/verbs/handoffs.mjs');
const { needsYouModel, overviewModel, workstreamKey, workstreamModel } = await import('../server/web/data.mjs');
const { freshBoard } = await import('./helpers/board-db.mjs');
const { seal } = await import('../server/notify/seal.mjs');
const { runVerb } = await import('../server/verbs/index.mjs');

process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-store-');

/* noon on a day, as a session acting then */
const on = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return { session: 's1', now: new Date(y, m - 1, d, 12, 0, 0) };
};

async function signIn(b) {
  const link = await boardLoginLink('/', { url: b.url, token: b.token });
  const res = await fetch(link.url, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}

test('a write on the board answers a page held on its long poll', async () => {
  const b = await startBoard();
  try {
    process.env.ASKERDO_BOARD_URL = b.url;
    process.env.ASKERDO_BOARD_TOKEN = b.token;
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' });
    const cookie = await signIn(b);
    const seq = b.db.prepare('SELECT max(seq) AS s FROM activity').get().s;
    const held = fetch(b.url + '/web/wait?after=' + seq, { headers: { cookie }, signal: AbortSignal.timeout(3000) }).then((r) => r.json());
    const early = await Promise.race([held, new Promise((ok) => setTimeout(() => ok('held'), 150))]);
    assert.equal(early, 'held', 'nothing new yet, so the poll waits');
    await boardCall('createRecord', { kind: 'task', name: 'One', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    assert.ok((await held).seq > seq, 'the write answered the held poll');
    const ahead = await fetch(b.url + '/web/wait?after=' + (seq + 1000), { headers: { cookie }, signal: AbortSignal.timeout(2000) });
    assert.ok((await ahead.json()).seq > seq, 'a page ahead of a restored board is answered at once');

    /* a renewal writes no row, yet the poll of a page calling its run unconfirmed is answered,
       and a page holding a running word says when it turns, as the pane's copies do */
    const tr = await boardCall('newTrack', { name: 'Knots', workstream: ws.id, session:'s1' }, { session:'s1' });
    const knot = await boardCall('capture', { track: tr.id, name: 'Tie the bowline', description: 'd' });
    const as = (name, input, ms) => boardRequest('POST', '/api/v1/verbs/' + name, { input, session: 's1', opts: { now: new Date(Date.now() - ms).toISOString() } }, { url: b.url, token: b.token });
    await as('taskUpdate', { id: knot.id, inHand: true }, 10 * 60000);
    const body = async () => {
      const tag = /<body([^>]*)>/.exec(await (await fetch(b.url + '/ws/' + ws.id, { headers: { cookie } })).text())[1];
      return Object.fromEntries([...tag.matchAll(/data-(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    };
    const before = await body();
    assert.ok(before.unheard, 'the page names the run it calls unconfirmed');
    const poll = (since) => fetch(b.url + '/web/wait?after=' + before.seq + '&since=' + since, { headers: { cookie }, signal: AbortSignal.timeout(3000) }).then((r) => r.json());
    const renewal = poll(before.at);
    assert.equal(await Promise.race([renewal, new Promise((ok) => setTimeout(() => ok('held'), 150))]), 'held');
    await as('renewRuns', {}, 0);
    assert.deepEqual((await renewal).runs, before.unheard.split(',').map(Number), 'the renewal answered the held poll with its run');
    assert.ok((await poll(before.at)).runs, 'a poll asked after the renewal, from before it, hears it at once');
    const after = await body();
    assert.ok(!after.unheard && Number(after.turn) > 0 && Number(after.turn) <= 3 * 60000, 'running now, with its turn: ' + JSON.stringify(after));
    // The paired helper goes straight to the board. A held page must
    // also hear that recovery even though there is no activity row.
    b.db.prepare('UPDATE runs SET heard = ? WHERE ended IS NULL').run(new Date(Date.now()-600000).toISOString());
    const again = await body();
    assert.ok(again.unheard);
    const view = await as('trackView',{track:tr.key,leaseSequence:true,ownerHeartbeat:true},0);
    const notification = poll(again.at);
    await as('leasedWrite',{operation:'trackHeartbeat',track:tr.key,leaseSeq:view.leaseSeq,since:view.holder.since,
      payload:{session:'s1',runs:view.ownerHeartbeat.map(r=>r.run)}},0);
    assert.deepEqual((await notification).runs,again.unheard.split(',').map(Number));
    assert.ok(!(await body()).unheard);
  } finally { await b.close(); }
});

/* the settings page's form, posted as a browser posts it */
const settingsPost = (b, headers, value, back = '/settings?tab=sessions') => fetch(b.url + '/settings/set', {
  method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
  body: new URLSearchParams({ key: 'main.window', value, back }).toString(),
});
const windowNow = (b) => pf.settings(b.db, {}).rows.find((r) => r.key === 'main.window').value;

test('a settings form posted from the signed-in board saves as the user from that device; a refusal draws the stored value again with the refusal line', async () => {
  const b = await startBoard();
  try {
    const cookie = await signIn(b);
    /* the page opens on Replies, and the row's form still names its own tab, so the save comes back there */
    const drawn = await (await fetch(b.url + '/settings', { headers: { cookie } })).text();
    const form = drawn.split('<form').find((f) => f.includes('name="key" value="main.window"')) || '';
    const back = (/name="back" value="([^"]*)"/.exec(form) || [])[1] || '';
    const res = await settingsPost(b, { cookie, origin: b.url }, '25', back.replace(/&amp;/g, '&'));
    assert.equal(res.status, 303);
    const to = new URL(res.headers.get('location'), b.url);
    assert.deepEqual([to.pathname, to.searchParams.get('tab'), to.searchParams.get('saved'), to.hash], ['/settings', 'sessions', 'main.window', '#s-main.window']);
    assert.equal(windowNow(b), 25);
    const row = b.db.prepare('SELECT actor, pc FROM activity ORDER BY seq DESC LIMIT 1').get();
    assert.deepEqual([row.actor, row.pc], ['user', 'test'], 'the activity row names the user and the signed-in device');
    const bad = await settingsPost(b, { cookie, origin: b.url }, '120');
    assert.equal(bad.status, 400);
    const page = await bad.text();
    const field = page.split('<form').find((f) => f.includes('name="key" value="main.window"')) || '';
    assert.deepEqual([/name="value" value="([^"]*)"/.exec(field)?.[1], /Not saved/.test(page), windowNow(b)], ['25', true, 25]);
  } finally { await b.close(); }
});

test('a settings post from another origin, with no origin, or with no web session changes nothing', async () => {
  const b = await startBoard();
  try {
    const cookie = await signIn(b);
    const before = windowNow(b);
    const seq = b.db.prepare('SELECT max(seq) AS s FROM activity').get().s;
    assert.equal((await settingsPost(b, { cookie, origin: 'http://evil.example' }, '25')).status, 403);
    assert.equal((await settingsPost(b, { cookie }, '25')).status, 403);
    assert.equal((await settingsPost(b, { origin: b.url }, '25')).status, 401);
    /* a device token is no web session: only the cookie writes from a page */
    assert.equal((await settingsPost(b, { authorization: 'Bearer ' + b.token, origin: b.url }, '25')).status, 401);
    assert.equal(windowNow(b), before);
    assert.equal(b.db.prepare('SELECT max(seq) AS s FROM activity').get().s, seq);
  } finally { await b.close(); }
});

test('the Notifications page saves from the signed-in board alone, comes back to the open card, and shows no key', async () => {
  const b = await startBoard();
  try {
    const cookie = await signIn(b);
    const run = (verb, input) => runVerb(b.db, verb, input, { pc: 'test' });
    const view = () => run('notifyView', {});
    const key = 'https://hooks.example.net/posters';
    const { id } = run('notifyPlace', { op: 'add', place: { kind: 'slack', name: 'Posters' }, keys: { url: seal(view().sealing.publicKey, 'slack', 'url', key) } });
    const post = (what, form, headers) => fetch(b.url + '/notifications/' + what, {
      method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form).toString(),
    });
    const own = { cookie, origin: b.url };
    for (const [headers, status] of [[{ cookie, origin: 'http://evil.example' }, 403], [{ cookie }, 403], [{ origin: b.url }, 401]]) {
      assert.equal((await post('set', { on: 'off' }, headers)).status, status);
    }
    assert.equal(view().on, true);
    const saved = await post('place', { id, at: id, open: id, wait: '5' }, own);
    assert.deepEqual([saved.status, saved.headers.get('location')], [303, '/notifications?edit=' + id + '#p-' + id]);
    assert.equal(view().places[0].wait, 5);
    assert.equal((await post('place', { id, at: id, open: id, wait: '7' }, own)).status, 400);
    assert.equal(view().places[0].wait, 5);
    const page = await (await fetch(b.url + '/notifications?edit=' + id, { headers: { cookie } })).text();
    assert.ok(page.includes('id="p-' + id + '"') && !page.includes('hooks.example.net'));
  } finally { await b.close(); }
});

test('what waits on you reads the same on every view: a question, a live handoff\'s line and an override; a waiting line dates from its handoff', () => {
  const db = freshBoard();
  const ws = w.createRecord(db, { kind: 'workstream', name: 'Harbour', description: 'd' }, on('2026-03-01'));
  const task = (name) => w.createRecord(db, { kind: 'task', name, description: 'd', workstream: ws.id }, on('2026-03-01'));
  const [paint, hang, lens] = [task('Paint the lamp room'), task('Hang the lamp'), task('Fit the lens')];
  const line = t.newTrack(db, { name: 'Lamp line', workstream: ws.id, tasks: [paint.id, hang.id] }, on('2026-03-01'));
  q.register(db, { name: 'lamp colour', gist: 'Which glass?', projectDir: 'C:/repos/harbour', session: 's1', blocking: true,
    ask: 'Clear (a, my pick) or red (b)?', pick: 'a', gates: [hang.id], options: [{ type: 'a', option: 'clear' }, { type: 'b', option: 'red' }] }, null, on('2026-03-02'));
  w.editRecord(db, { id: paint.id, inHand: true }, on('2026-03-02'));
  w.readRecord(db, { id: paint.id, session: 's2' });
  o.overrideRequest(db, { kind: 'fix', items: [{ record: paint.id, intent: 'White walls' }], reason: 'an audit', summary: 'Rewrite the intent' }, on('2026-03-02'));
  const h = writeHandoff(db, { track: line.id, focus: 'Paint next.', state: 'Half done.', verify: [{ path: 'C:/repos/harbour' }], waitingOnUser: ['Pick the glass'], session: 's1' }, on('2026-03-02'));
  w.noteRecord(db, { id: hang.id, text: 'a later note moves the line' }, on('2026-03-05'));
  /* a snoozed question sits in the page's asleep list, in no view's count */
  const nap = q.register(db, { name: 'lens maker', gist: 'Who?', projectDir: 'C:/repos/harbour', session: 's1', blocking: true,
    ask: 'Ana (a, my pick) or Bo (b)?', pick: 'a', options: [{ type: 'a', option: 'Ana' }, { type: 'b', option: 'Bo' }] }, null, on('2026-03-03'));
  q.snooze(db, { id: nap.id, wakeOn: lens.id }, null, on('2026-03-03'));

  const opts = { now: new Date(2026, 2, 6, 12) };
  const all = needsYouModel(db, {}, opts);
  assert.deepEqual([all.asleep.map((x) => x.id), all.asleep[0].snooze.wakeOn, all.items.some((i) => i.id === nap.id)], [[nap.id], lens.id, false]);
  const kinds = [...new Set(all.items.map((i) => i.kind))];
  assert.deepEqual(kinds, ['question', 'handoff', 'override'], 'each kind, the question first: ' + all.items.map((i) => i.text).join(' | '));
  const over = overviewModel(db, opts);
  const wsm = workstreamModel(db, workstreamKey(db, ws.id), opts);
  assert.deepEqual([over.needs.count, over.cards[0].needs.count, wsm.needs.count], [all.count, all.count, all.count], 'the strip, the card and the panel count what the page lists');
  assert.equal(all.face, 'blocking');
  const tr = wsm.g.tracks[0];
  assert.equal(tr.since, h.created, 'waiting since its handoff');
  assert.ok(lineWords(tr, wsm.D).some((b) => b[1].includes('Mar 2')), 'not the later note: ' + JSON.stringify(lineWords(tr, wsm.D)));
  /* the pages carry the redrawn picture's data, the same reading of what holds the line */
  const pill = over.picture.ov.find((x) => x.id === ws.id);
  assert.ok(pill && pill.opens && pill.gatedQ.length === 1 && pill.needs, JSON.stringify(pill));
  const P = wsm.picture.ws[ws.id];
  assert.deepEqual([P.tracks.map((x) => x.id), P.crit.n, wsm.picture.tasks[hang.id].st], [[line.id], 1, 'gated']);
});
