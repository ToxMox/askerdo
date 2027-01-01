/* The board's own notifications, on a board of its own against a local server shaped as the services are. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');
const { openDb } = await import('../server/db.mjs');
const { migrate } = await import('../server/migrate.mjs');
const { createApi, newToken } = await import('../server/api.mjs');
const { runVerb } = await import('../server/verbs/index.mjs');
const { newNotifyKey } = await import('../server/notify-key.mjs');
const { API, PROTOCOL, PROTOCOL_HEADER } = await import('../server/paths.mjs');
const { seal } = await import('../server/notify/seal.mjs');
const { keyEntry, keysRoutes, rememberedIn } = await import('../lib/notify-keys.mjs');

async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function service(t) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      /* a server that repeats the path it was asked for, as many do */
      if (req.url.startsWith('/gone/')) { res.writeHead(404); return res.end('Cannot POST ' + req.url); }
      res.writeHead(200); return res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { seen, base: 'http://127.0.0.1:' + server.address().port };
}

/* A board on a file, which stops and starts again; `clock.at` is the sender's time. */
function board(t, notify = {}) {
  const dir = tempDir('askerdo-notify-');
  const clock = { at: new Date(2027, 2, 1, 12, 0, 0).getTime() };
  const log = [];
  const b = {
    dir, clock, log, notify,
    start(more = {}) {
      b.db = openDb(join(dir, 'askerdo.db'));
      migrate(b.db);
      b.api = createApi({ db: b.db, dataDir: dir, readPool: null, notify: { now: () => new Date(clock.at), log: (l) => log.push(l), sleep: async () => {}, burstMs: 1, nameMs: 300, ...b.notify, ...more } });
    },
    async stop() { await b.api.close(); b.db.close(); },
    call(name, input, actor = { pc: 'Desktop' }) { const r = runVerb(b.db, name, input, actor); b.api.pump(); return r; },
    view: () => runVerb(b.db, 'notifyView', {}),
    /* the newest alert of this title, as the page lists it */
    told: (title) => b.view().sent.find((s) => s.title === title),
    sealed: (kind, field, value) => seal(b.view().sealing.publicKey, kind, field, value),
    place(kind, place, keys, events) {
      return b.call('notifyPlace', { op: 'add', place: { kind, ...place }, keys: Object.fromEntries(Object.entries(keys).map(([f, v]) => [f, b.sealed(kind, f, v)])), events }).id;
    },
  };
  b.start();
  t.after(() => b.stop().catch(() => {}));
  return b;
}

const ask = (b, text, more = {}, session = 't3-poster') => b.call('register', {
  kind: 'choice', name: text.replace('?', ''), ask: text, blocking: false, project: 'Posters', projectRepo: 'example.net/shop/posters', session, track: null,
  options: [{ type: 'a', option: 'Matte paper', then: 'no glare', catch: 'duller' }, { type: 'b', option: 'Glossy paper', then: 'bright', catch: 'glare' }], pick: 'a', because: 'it hangs by a window', ...more,
}, { session, pc: 'Desktop' });
const hook = (b, s, name, more = {}, events = ['blocking', 'open']) => b.place('webhook', { name, ...more }, { url: s.base + '/' + name }, events);
const got = (s, name) => s.seen.filter((r) => r.url === '/' + name).map((r) => JSON.parse(r.body));
const outcome = (line, name) => { const o = line && line.to.find((x) => x.name === name); return o && (o.why || o.how); };

test('an alert meets the gates in order, and one that waits survives a restart and is dropped when settled', async (t) => {
  const s = await service(t);
  const b = board(t);
  hook(b, s, 'now');
  hook(b, s, 'later', { wait: 5 });
  hook(b, s, 'others', { only: { projects: ['example.net/shop/website'], tracks: [] } });
  hook(b, s, 'night', { quiet: { mode: 'own', from: '11:00', to: '13:00' } });
  hook(b, s, 'never', { on: false });
  hook(b, s, 'unticked', {}, ['handoff']);

  const first = ask(b, 'Which paper for the poster?');
  const line = await until(() => { const l = b.told('Which paper for the poster?'); return outcome(l, 'now') === 'sent' && l; });
  assert.deepEqual(line.to.map((o) => [o.name, o.why || o.how]).sort(), [['later', 'waiting'], ['night', 'quiet'], ['now', 'sent']]);

  /* quiet times let a question that holds up work through once the page says so; a pause stops it all the same */
  b.call('notifySet', { quiet: { blockers: true } });
  ask(b, 'May I send the poster to the printer?', { blocking: true });
  await until(() => outcome(b.told('May I send the poster to the printer?'), 'night') === 'sent');
  b.call('notifySet', { pause: 'hour' });
  ask(b, 'Which ink for the poster?', { blocking: true });
  await until(() => outcome(b.told('Which ink for the poster?'), 'night') === 'paused');
  b.call('notifySet', { pause: '' });

  /* the first is answered in time, the second's minutes run out while the board is down */
  b.call('answer', { id: first.id, pick: 'a' }, { user: true });
  assert.equal(outcome(b.told('Which paper for the poster?'), 'later'), 'settled');
  await b.stop();
  b.clock.at += 6 * 60000;
  b.start();
  await until(() => outcome(b.told('May I send the poster to the printer?'), 'later') === 'sent');
  assert.equal(got(s, 'later').length, 1);
  assert.equal(got(s, 'others').length + got(s, 'never').length + got(s, 'unticked').length, 0);

  /* one the board was down for too long is listed as missed */
  ask(b, 'Which frame for the poster?');
  await until(() => outcome(b.told('Which frame for the poster?'), 'later') === 'waiting');
  await b.stop();
  b.clock.at += 60 * 60000;
  b.start();
  await until(() => outcome(b.told('Which frame for the poster?'), 'later') === 'late');
  assert.equal(got(s, 'later').length, 1);
});

test('a question back on its day inside quiet times is told when they end, and a scrub takes its text out of what is stored', async (t) => {
  const s = await service(t);
  const b = board(t);
  hook(b, s, 'phone', { wait: 5 }, ['woken', 'open', 'blocking']);
  b.call('notifySet', { quiet: { from: '23:00', to: '07:00' } });
  const q = ask(b, 'Which paper for the poster at the shop door?');
  await until(() => outcome(b.told('Which paper for the poster at the shop door?'), 'phone') === 'waiting');
  b.call('snooze', { id: q.id, until: '2999-01-02' });
  const at = (d, h) => { b.clock.at = new Date(2999, 0, d, h, 0, 30).getTime(); };
  at(2, 0);
  b.call('list', {}, { pc: 'Desktop', now: new Date(b.clock.at) });
  const back = () => b.view().sent.find((l) => l.event === 'woken');
  await until(() => outcome(back(), 'phone') === 'quiet');
  assert.equal(got(s, 'phone').length, 0);

  /* the board's PC slept past the end of the quiet time: the question comes all the same, after the place's own wait */
  await b.stop();
  at(2, 9);
  b.start();
  await until(() => back().to[0].why === '' && back().to[0].how === 'waiting');
  await b.stop();
  b.clock.at += 5 * 60000;
  b.start();
  await until(() => outcome(back(), 'phone') === 'sent');
  assert.equal(got(s, 'phone').length, 1);

  /* a stored title may end in the middle of the text a scrub takes out */
  const code = 'doorcode-4711-blue';
  const long = 'May the printer come in by the side door '.padEnd(185, '.') + ' ' + code;
  const q2 = ask(b, long + '?', { blocking: true, name: 'Side door' });
  await until(() => b.view().sent[0].title.startsWith('May the printer') && outcome(b.view().sent[0], 'phone'));
  b.call('threadName', { session: 't3-poster', name: 'Door ' + code });
  const r = b.call('overrideRequest', { kind: 'scrub', items: [{ record: q2.id, text: code }], reason: 'a door code', summary: 'Take a code out' }, { session: 't3-poster', pc: 'Desktop' });
  b.call('overrideDecide', { request: r.request, decision: 'allow' }, { user: true });
  const stored = JSON.stringify(['notify_sent', 'notify_due', 'thread_names'].map((n) => b.db.prepare('SELECT * FROM ' + n).all()));
  assert.ok(!stored.includes(code.slice(0, 10)), stored);
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM notify_due').get().n, 1, 'what still waits is still told');
});

/* One PC's stream, its `notify` frames as they come. */
async function stream(t, b, port, device) {
  const { token } = newToken(b.db, device);
  const stop = new AbortController();
  t.after(() => stop.abort());
  const headers = { authorization: 'Bearer ' + token, [PROTOCOL_HEADER]: String(PROTOCOL), 'content-type': 'application/json' };
  const url = 'http://127.0.0.1:' + port + API;
  const res = await fetch(url + '/events', { headers, signal: stop.signal });
  const frames = [];
  (async () => {
    let text = '';
    for await (const c of res.body) {
      text += Buffer.from(c).toString('utf8');
      for (let i = text.indexOf('\n\n'); i >= 0; i = text.indexOf('\n\n')) {
        const m = /event: notify\ndata: (.*)/.exec(text.slice(0, i));
        if (m) frames.push(JSON.parse(m[1]));
        text = text.slice(i + 2);
      }
    }
  })().catch(() => {});
  const post = async (name, input) => (await fetch(url + '/verbs/' + name, { method: 'POST', headers, body: JSON.stringify({ input }) })).json();
  return { frames, post, popups: () => frames.filter((f) => f.popup).map((f) => f.popup) };
}

test('a popup comes up on the PCs that are switched on, each with its own sound', async (t) => {
  const b = board(t);
  const { port } = await b.api.listen(0);
  const pcs = {};
  for (const pc of ['Desktop', 'Studio', 'Laptop', 'Old']) pcs[pc] = await stream(t, b, port, pc);
  for (const pc of ['Desktop', 'Studio', 'Laptop']) await pcs[pc].post('notifyView', { here: { version: '1', popup: true, mac: false, places: [] } });
  b.call('notifySet', { popup: { pcs: { Laptop: { on: false }, Studio: { sound: false } }, sounds: { open: 'Mail' } } });
  ask(b, 'Which paper for the poster?');
  await until(() => pcs.Desktop.popups().length && pcs.Studio.popups().length);
  const [p] = pcs.Desktop.popups();
  assert.deepEqual([p.sound, pcs.Studio.popups()[0].sound], ['Mail', 'silent']);
  assert.ok(p.title.includes('Which paper') && p.whereNames.project === 'Posters' && p.whereNames.pc === 'Desktop');
  assert.equal(pcs.Laptop.popups().length + pcs.Old.popups().length, 0);

  /* a thread's wait is raised once, not beside its own open question, and taken down when it goes on */
  const wait = { event: 'needs-you', session: 't3-flyer', key: 'w1', says: 'Shall I print the flyer?', thread: 'Spring flyer' };
  assert.equal((await pcs.Desktop.post('raiseAlert', { ...wait, session: 't3-poster', key: 'w0' })).result.raised, false);
  assert.equal((await pcs.Desktop.post('raiseAlert', wait)).result.raised, true);
  await pcs.Desktop.post('raiseAlert', wait);
  await until(() => pcs.Studio.popups().length === 2);
  const told = pcs.Studio.popups()[1];
  assert.deepEqual([told.whereNames.thread, told.key, told.session], ['Spring flyer', 'w1', 't3-flyer']);
  assert.equal((await pcs.Desktop.post('settleAlert', { session: 't3-flyer' })).ok, true);
  await until(() => pcs.Studio.frames.some((f) => f.gone && f.gone.includes('w1')));
  assert.equal((await pcs.Desktop.post('raiseAlert', { ...wait, event: 'handoff' })).ok, false);

  /* a Test waits for its send and answers over the same route */
  assert.deepEqual((await pcs.Desktop.post('notifyTest', { id: 'popup' })).result.pcs.sort(), ['Desktop', 'Studio']);
});

test("news from before the first place is the PCs' own to send, a nameless thread's burst stays one, and news a stop caught comes at the next start", async (t) => {
  const s = await service(t);
  const b = board(t, { burstMs: 50 });
  const { port } = await b.api.listen(0);
  const pc = await stream(t, b, port, 'Desktop');
  await pc.post('notifyView', { here: { version: '1', popup: true, mac: false, places: [] } });
  ask(b, 'Which paper for the poster?');
  hook(b, s, 'phone');
  for (let i = 1; i <= 7; i += 1) ask(b, 'Poster ' + i + '?');
  await until(() => outcome(b.told('Poster 7?'), 'phone'));
  await until(() => got(s, 'phone').length >= 5 && pc.popups().length >= 5);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([got(s, 'phone').length, pc.popups().length], [5, 5]);
  assert.equal(outcome(b.told('Which paper for the poster?'), 'phone'), undefined);

  ask(b, 'Which ink for the poster?');
  await b.stop();
  b.start();
  await until(() => outcome(b.told('Which ink for the poster?'), 'phone') === 'sent');
});

/* Every file under a folder that holds one of the texts, or a piece of one in the encodings a leak would take. */
function holding(dir, texts) {
  const forms = texts.flatMap((x) => [x, Buffer.from(x).toString('base64').replace(/=+$/, ''), Buffer.from(x).toString('hex'), encodeURIComponent(x)]);
  const out = [];
  for (const n of readdirSync(dir, { recursive: true })) {
    const p = join(dir, n);
    if (statSync(p).isFile()) { const body = readFileSync(p).toString('latin1'); if (forms.some((f) => body.includes(f))) out.push(String(n)); }
  }
  return out;
}

test('a key goes in sealed and is never in a view, the database, a log, an error or a backup; a changed unlocking key asks for it again', async (t) => {
  const s = await service(t);
  const b = board(t, { key: newNotifyKey() });
  const { port } = await b.api.listen(0);
  const pc = await stream(t, b, port, 'Desktop');
  const secrets = ['posterhookkey1234567890', 'posterheader0987654321', 'posterreplaced5555555'];
  const said = [];
  const hear = async (name, input) => { const r = await pc.post(name, input); said.push(JSON.stringify(r)); return r; };
  const url = s.base + '/gone/' + secrets[0];

  said.push(JSON.stringify(await hear('notifyPlace', { op: 'add', place: { kind: 'webhook', url } })));
  said.push(JSON.stringify(await hear('notifyPlace', { op: 'add', place: { kind: 'webhook' }, keys: { url } })));
  assert.ok(said.every((x) => x.includes('"ok":false')), 'a key that is not sealed is refused');
  const added = await hear('notifyPlace', { op: 'add', events: ['open'], place: { kind: 'webhook', name: 'Printer' }, keys: { url: b.sealed('webhook', 'url', url), headers: b.sealed('webhook', 'headers', { 'X-Key': secrets[1] }) } });
  const id = added.result.id;
  assert.equal(added.result.places[0].keys.url.set, true);
  await assert.rejects(async () => { const r = await hear('notifyKey', { id, keys: { url: b.sealed('webhook', 'headers', url) } }); if (!r.ok) throw new Error(r.error); }, 'sealed for another field');

  /* the service's own words hold the path, which is the key */
  ask(b, 'Which paper for the poster?');
  await until(() => outcome(b.told('Which paper for the poster?'), 'Printer') === 'failed');
  assert.ok(s.seen.some((r) => r.url.includes(secrets[0]) && r.headers['x-key'] === secrets[1]), 'the key did reach its service');
  assert.ok(b.view().places[0].failing);
  await hear('notifyTest', { id });
  await hear('notifyKey', { id, keys: { url: b.sealed('webhook', 'url', s.base + '/' + secrets[2]) } });
  assert.equal(b.view().places[0].failing, null, 'a new key clears the failure');
  assert.equal((await hear('notifyTest', { id })).result.ok, true);

  const { backup } = await import('../server/maint.mjs');
  const backups = join(tempDir('askerdo-notify-backup-'), 'b');
  mkdirSync(backups, { recursive: true });
  backup(b.db, backups);
  b.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const everywhere = said.join('\n') + b.log.join('\n') + JSON.stringify(b.view()) + JSON.stringify(b.db.prepare('SELECT line FROM activity').all());
  for (const x of secrets) assert.ok(!everywhere.includes(x), 'a key was told');
  assert.deepEqual(holding(b.dir, secrets), []);
  assert.ok(readdirSync(backups).length);
  assert.deepEqual(holding(backups, secrets), []);
  assert.deepEqual(readdirSync(backups, { recursive: true }).filter((n) => /notify/.test(n)), []);

  await b.stop();
  b.start({ key: newNotifyKey() });
  const [p] = b.view().places;
  assert.deepEqual([p.name, p.keys.url.set, p.keys.url.again, p.needs.includes('url')], ['Printer', true, true, true]);
  b.call('notifyKey', { id, keys: { url: b.sealed('webhook', 'url', s.base + '/again'), headers: null } });
  assert.deepEqual(b.view().places[0].needs, []);
});

test("a PC's page for keys seals them for the board it knows, refuses a changed board key until the user accepts it, and takes a write from itself alone", async (t) => {
  const b = board(t);
  const remembered = rememberedIn(join(b.dir, 'pc', 'notify-board-keys.json'));
  const entry = keyEntry({ board: 'http://shop.example:8787', remembered, call: async (verb, input) => b.call(verb, input) });
  const routes = keysRoutes({ entry, pc: () => ({}), saveEditor: () => assert.fail('no editor was sent') });
  const host = '127.0.0.1:4777';
  const post = (body, origin = 'http://' + host) => routes({ method: 'POST', path: 'api', origin, host, body });
  const add = { op: 'add', place: { kind: 'slack', name: 'Posters' }, keys: { url: 'https://hooks.example.net/posters' } };
  const added = await post(add);
  assert.equal(added.status, 200);
  const keySet = () => b.view().places.map((p) => p.keys.url.set);
  assert.deepEqual(keySet(), [true]);
  /* the board's key is another one now, as after a move */
  const real = remembered.get('http://shop.example:8787');
  remembered.set('http://shop.example:8787', '1111 2222 3333 4444');
  const refused = await post(add);
  assert.deepEqual([refused.status, refused.body.changed, keySet().length], [400, { was: '1111 2222 3333 4444', now: real }, 1]);
  /* the board's own page cannot say yes for the user */
  assert.equal((await post({ ...add, accept: real }, 'http://shop.example:8787')).status, 403);
  assert.equal((await routes({ method: 'POST', path: 'api/pc', origin: undefined, host, body: { editor: { file: 'calc' } } })).status, 403);
  assert.equal(keySet().length, 1);
  assert.equal((await post({ ...add, accept: real })).status, 200);
  assert.deepEqual([keySet(), remembered.get('http://shop.example:8787')], [[true, true], real]);
  /* an answer altered on its way, which calls the key a plain field */
  const passed = [];
  const altered = keyEntry({ board: 'http://shop.example:8787', remembered, call: async (verb, input) => {
    passed.push(JSON.stringify(input));
    const v = b.call(verb, input);
    return { ...v, kinds: v.kinds.map((k) => ({ ...k, fields: k.fields.map((f) => ({ ...f, secret: false })) })) };
  } });
  assert.equal((await altered.view()).kinds.find((k) => k.kind === 'slack').fields.find((f) => f.key === 'url').secret, true);
  await altered.add(add);
  assert.ok(!passed.join().includes('hooks.example.net'));
});

test('the unlocking key is read from a named file, else a setting, else one the board makes, which goes once a setting is there', async (t) => {
  const s = await service(t);
  const b = board(t);
  const made = join(b.dir, 'private', 'notify-unlock-key');
  const id = hook(b, s, 'first');
  assert.deepEqual([b.view().sealing.where, b.view().sealing.weak, existsSync(made)], ['made', true, true]);
  const works = async (where) => {
    assert.deepEqual([b.view().sealing.where, b.view().sealing.weak, b.view().sealing.problem], [where, false, '']);
    assert.equal((await runVerb(b.db, 'notifyTest', { id })).ok, true);
  };
  await b.stop();
  /* an empty setting is none */
  b.start({ key: ' ' });
  assert.equal(b.view().sealing.where, 'made');
  await b.stop();
  const key = newNotifyKey();
  b.start({ key });
  await works('setting');
  assert.equal(existsSync(made), false);
  await b.stop();
  const file = join(tempDir('askerdo-notify-key-'), 'key');
  writeFileSync(file, key + '\n');
  b.start({ keyFile: file, key: newNotifyKey() });
  await works('file');
});

test('a renamed thread shows its new name, and a settled question is taken back', async (t) => {
  const s = await service(t);
  const b = board(t);
  b.place('ntfy', { name: 'Phone', server: s.base }, { topic: 'posters' }, ['open', 'blocking']);
  b.place('ntfy', { name: 'Shared', server: s.base + '/shared', detail: 'discreet' }, { topic: 'posters' }, ['open', 'blocking']);
  b.call('notifyView', { here: { version: '1', popup: true, mac: false, places: [] } });
  const sent = (at = '/') => s.seen.filter((r) => r.method === 'POST' && r.url === at).map((r) => JSON.parse(r.body));

  /* the first alert waits a moment for a name its PC is about to tell */
  const q = ask(b, 'Which paper for the poster?');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent().length, 0);
  b.call('threadName', { session: 't3-poster', name: 'Poster layout' });
  await until(() => sent().length === 1 && sent('/shared/').length === 1);
  assert.equal(sent()[0].title, 'Poster layout');
  assert.ok(['Which paper for the poster?', 'Posters', 'T3', 'Desktop', q.id].every((x) => sent()[0].message.includes(x)), sent()[0].message);
  assert.ok(!/poster/i.test(sent('/shared/')[0].title + sent('/shared/')[0].message), 'without names');

  assert.equal(b.call('threadName', { session: 't3-poster', name: 'Spring poster' }).changed, true);
  ask(b, 'Which ink for the poster?');
  await until(() => sent().length === 2);
  assert.equal(sent()[1].title, 'Spring poster');

  await until(() => outcome(b.told('Which paper for the poster?'), 'Phone') === 'sent');
  b.call('answer', { id: q.id, pick: 'a' }, { user: true });
  const clear = await until(() => s.seen.find((r) => r.method === 'PUT'));
  assert.ok(clear.url.includes(sent()[0].sequence_id));
});

test("a PC's move adds no place twice, and the first PC's own settings become the board's", async (t) => {
  const s = await service(t);
  const b = board(t);
  const here = { version: '1', popup: true, mac: false, places: [{ name: 'Phone', kind: 'ntfy', away: true }] };
  b.call('notifyView', { here: { ...here, settings: { on: true, quietFrom: '22:00', quietTo: '06:00', categories: { open: { show: false }, blocking: { show: true, sound: 'Mail' } } } } });
  const v = b.call('notifyView', { here: { ...here, settings: { on: false, quietFrom: '', quietTo: '', categories: {} } } }, { pc: 'Studio' });
  assert.deepEqual([v.on, v.quiet.from, v.ticks.popup.includes('open'), v.popup.sounds.blocking], [true, '22:00', false, 'Mail']);

  b.call('notifySet', { move: 'Desktop' });
  assert.equal(b.view().popup.pcs.find((p) => p.pc === 'Desktop').moving, true);
  const move = (topic) => b.call('notifyPlace', { op: 'add', moved: true, place: { kind: 'ntfy', name: 'Phone', server: s.base }, keys: { topic: b.sealed('ntfy', 'topic', topic) } });
  const first = move('posters');
  const again = move('posters');
  assert.deepEqual([again.id, again.already, again.places.length], [first.id, true, 1]);
  assert.equal(move('flyers').places.length, 2);
  b.call('notifyView', { here: { ...here, places: [] } });
  assert.equal(b.view().popup.pcs.find((p) => p.pc === 'Desktop').moving, false);
});
