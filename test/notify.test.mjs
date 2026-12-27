/* The server-side notification channel, tested with no popup in sight: every
   case injects the platform and the relay, so the file runs identically on CI
   and on Windows, raises no real notification, and writes only to temp roots. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { CAP, DEFAULTS, ENSURE_STEP_MS, ENSURE_WAIT_MS, attributionOf, categoryOf, createNotifier, createWorkNotifier, defaultCategories, defaultEditor, enrichEvents, inQuietHours, pauseUntil, RELAY_MS, rowFor, saveSettings, settingsPath } from '../lib/notify.mjs';
import { quietPort, tempDir } from './helpers/sandbox.mjs';

/* synthetic identity: a 32-hex shape assembled here, never a real secret */
const SECRET = 'a1b2c3d4'.repeat(4);
const PORT = 4321;

function fakeLog() {
  const lines = [];
  const fn = (line) => lines.push(line);
  fn.lines = lines;
  return fn;
}

/* An available channel on any platform: win32 injected, and a relay that records
   every alert it is handed; `pushAlert: null` is the caller with NO relay. */
function notifier(over = {}) {
  const root = over.root || tempDir('nd-notify-');
  mkdirSync(join(root, 'board'), { recursive: true });
  const log = over.log || fakeLog();
  const seen = [];
  const recording = (alert) => { seen.push(alert); return true; };
  const relay = over.pushAlert === undefined ? recording : over.pushAlert;
  const n = createNotifier({
    root,
    port: over.port === undefined ? PORT : over.port,
    secret: over.secret === undefined ? SECRET : over.secret,
    instance: 'inst01',
    platform: over.platform || 'win32',
    pushAlert: relay === null ? undefined : relay,
    /* the injected clock the quiet-hours gate reads, midday by default so a
       case that says nothing about it is never inside a window */
    now: over.now || (() => new Date(2026, 7, 21, 12, 0, 0)),
    log,
  });
  return { n, root, seen, log };
}

/* ---- settings ---------------------------------------------------------- */

/* The eight rows as they arrive out of the box, written here rather than
   imported so the case would fail if defaultCategories quietly changed one. */
const EIGHT = () => ({
  blocking: { show: true, sound: 'Default' },
  open: { show: true, sound: 'Default' },
  closed: { show: true, sound: 'Default' },
  woken: { show: true, sound: 'Default' },
  'task-completed': { show: true, sound: 'Default' },
  'task-dropped': { show: true, sound: 'Default' },
  'plan-closed': { show: true, sound: 'Default' },
  'needs-you': { show: true, sound: 'Default' },
  collapse: { show: true, sound: 'Default' },
});

test('settings default, merge over the defaults, and are created exactly once', () => {
  const { n, log } = notifier();
  assert.deepEqual(n.loadSettings(), { ...DEFAULTS, categories: EIGHT() },
    'an absent file reads as the defaults');
  assert.equal(existsSync(n.file), false, 'and a read never creates it');

  assert.equal(n.ensureSettings(), true);
  const first = readFileSync(n.file, 'utf8');
  assert.deepEqual(JSON.parse(first), {
    enabled: true, tray: true,
    quietFrom: '', quietTo: '',
    categories: EIGHT(),
    /* the three open keys retired and ONE editor target took their place,
       two templates and no third */
    editor: { file: 'vscode://file/{path}:{line}:{col}', folder: 'vscode://file/{path}/' },
    /* the pause is APPENDED to DEFAULTS, so it lands on disk at the first
       ensure like every other key, and a file written before it existed reads
       as no pause */
    pausedUntil: '',
  });
  assert.equal(n.ensureSettings(), false, 'never overwritten afterwards');
  assert.equal(readFileSync(n.file, 'utf8'), first, 'byte for byte');

  /* a hand edit, read on the next tick, exactly as a page write is */
  writeFileSync(n.file, JSON.stringify({ categories: { open: { show: false } } }));
  assert.equal(n.loadSettings().categories.open.show, false,
    'a file naming one field of one row stays valid');
  assert.equal(n.loadSettings().categories.blocking.sound, 'Default',
    'and everything it did not name is the default');
  assert.deepEqual(log.lines, [], 'and none of that is worth a log line');
});

/* THE QUIET HOURS, against an injected clock and never against the real one. */
test('the quiet-hours window gates on a clock, wraps midnight, and is off when it is empty', () => {
  const at = (h, m) => new Date(2026, 0, 15, h, m, 0);
  /* a plain window inside one day */
  assert.equal(inQuietHours(at(13, 0), '12:00', '14:00'), true);
  assert.equal(inQuietHours(at(12, 0), '12:00', '14:00'), true, 'the start is inside');
  assert.equal(inQuietHours(at(14, 0), '12:00', '14:00'), false, 'the end is outside');
  assert.equal(inQuietHours(at(11, 59), '12:00', '14:00'), false);
  /* and one that WRAPS MIDNIGHT: 22:00 to 07:00 is the night, not the day */
  assert.equal(inQuietHours(at(23, 30), '22:00', '07:00'), true);
  assert.equal(inQuietHours(at(3, 0), '22:00', '07:00'), true);
  assert.equal(inQuietHours(at(7, 0), '22:00', '07:00'), false);
  assert.equal(inQuietHours(at(12, 0), '22:00', '07:00'), false);
  /* EQUAL ENDS ARE OFF rather than always-on: a person who set both to the
     same minute meant nothing, and an always-on window looks like a break */
  assert.equal(inQuietHours(at(9, 0), '09:00', '09:00'), false);
  /* empty is off, and so is anything that is not a time */
  assert.equal(inQuietHours(at(9, 0), '', ''), false);
  assert.equal(inQuietHours(at(9, 0), '22:00', ''), false);
  assert.equal(inQuietHours(at(9, 0), 'half past nine', '10:00'), false);
  assert.equal(inQuietHours(at(9, 0), '24:00', '25:00'), false);
  assert.equal(inQuietHours(at(9, 0), '9:00', '10:00'), false, 'HH:MM and nothing looser');
  assert.equal(inQuietHours(at(9, 0), null, undefined), false);
});

test('a malformed settings file falls back to the defaults and logs ONCE', () => {
  const { n, log } = notifier();
  writeFileSync(n.file, 'not json at all\n');
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(n.loadSettings(), { ...DEFAULTS, categories: EIGHT() });
  }
  assert.deepEqual(log.lines, ['notify: settings file is malformed; using defaults'],
    'a file that stays broken must not write a line every five seconds');
});

/* THE ROW AN EVENT IS UNDER, for both halves and in one function. */
test('categoryOf places every event shape, and blocking beats woken', () => {
  assert.equal(categoryOf({ kind: 'open', blocking: false }), 'open');
  assert.equal(categoryOf({ kind: 'open', blocking: true }), 'blocking');
  assert.equal(categoryOf({ kind: 'open', blocking: false, woken: true }), 'woken');
  /* a blocking question coming back off a snooze blocks work exactly as a new
     one does, and the blocking row is the one that decides stickiness */
  assert.equal(categoryOf({ kind: 'open', blocking: true, woken: true }), 'blocking');
  assert.equal(categoryOf({ kind: 'closed', status: 'answered' }), 'closed');
  assert.equal(categoryOf({ kind: 'closed', status: 'dropped', blocking: true }), 'closed');
  assert.equal(categoryOf({ kind: 'collapse' }), 'collapse');
  /* the work half keys on the ENDING first, so a plan and a workstream closing
     land on the ONE row both endings mean */
  assert.equal(categoryOf({ id: 'T-1', ending: 'done' }), 'task-completed');
  assert.equal(categoryOf({ id: 'T-1', ending: 'dropped' }), 'task-dropped');
  assert.equal(categoryOf({ id: 'P-1', ending: 'closed' }), 'plan-closed');
  assert.equal(categoryOf({ id: 'WS-1', ending: 'closed' }), 'plan-closed');
  /* an event nothing can place is ungated rather than silently dropped */
  assert.equal(categoryOf({}), '');
  assert.equal(categoryOf(null), '');
  assert.equal(rowFor(DEFAULTS, '').show, true);
  assert.equal(rowFor(DEFAULTS, 'nope').sound, 'Default', 'a row that is not there is the default');
  /* the DEFAULTS rows are frozen row by row, so the one reader that does read
     straight out of them cannot move them */
  assert.ok(Object.isFrozen(DEFAULTS.categories.blocking));
  assert.ok(Object.isFrozen(DEFAULTS.categories));
});

/* ---- the alert --------------------------------------------------------- */

test('one tick raises at most five alerts and collapses the rest into one', async () => {
  const { n, seen } = notifier();
  const events = [];
  for (let i = 1; i <= 7; i++) {
    events.push({ kind: 'open', id: 'Q' + i, name: 'shape ' + i, blocking: false });
  }
  const raised = await n.raise(events, DEFAULTS);
  assert.equal(seen.length, CAP, 'a store that changed seven times does not stack seven cards');
  assert.equal(raised, CAP);
  const last = seen[CAP - 1];
  assert.equal(last.kind, 'info');
  assert.match(last.title, /^3 more/, 'nothing is dropped silently');
  assert.equal(last.card, undefined, 'and the summary names no record: it opens the board');

  /* exactly at the cap, every event still gets its own card */
  const two = notifier();
  assert.equal(await two.n.raise(events.slice(0, CAP), DEFAULTS), CAP);
  assert.equal(two.seen.length, CAP);
  for (const a of two.seen) assert.notEqual(a.kind, 'info');
});

/* ---- the gate order --------------------------------------------- */

/* A settings object with one row changed and everything else at its default. */
function withRow(key, over) {
  const categories = defaultCategories();
  categories[key] = { ...categories[key], ...over };
  return { ...DEFAULTS, categories };
}

test('a row silences its own category and no other, before the alert is built', async () => {
  const events = [
    { kind: 'open', id: 'Q1', name: 'a', blocking: true },
    { kind: 'open', id: 'Q2', name: 'b', blocking: false },
    { kind: 'open', id: 'Q3', name: 'c', blocking: false, woken: true },
    { kind: 'closed', id: 'Q4', name: 'd', status: 'answered' },
  ];
  const seenIds = async (settings) => {
    const { n, seen } = notifier();
    await n.raise(events, settings);
    return seen.map((a) => a.card);
  };
  assert.deepEqual(await seenIds(DEFAULTS), ['Q1', 'Q2', 'Q3', 'Q4']);
  assert.deepEqual(await seenIds(withRow('blocking', { show: false })), ['Q2', 'Q3', 'Q4']);
  assert.deepEqual(await seenIds(withRow('open', { show: false })), ['Q1', 'Q3', 'Q4']);
  assert.deepEqual(await seenIds(withRow('woken', { show: false })), ['Q1', 'Q2', 'Q4']);
  assert.deepEqual(await seenIds(withRow('closed', { show: false })), ['Q1', 'Q2', 'Q3']);
  /* a hidden category is not a raised alert either: the count answers what was
     offered, and nothing was */
  const off = notifier();
  assert.equal(await off.n.raise([events[0]], withRow('blocking', { show: false })), 0);
  assert.equal(off.seen.length, 0);
});

/* ---- the settings write ----------------------------------------- */

test('a page write patches the file, materialises the map, and drops the three booleans', () => {
  const root = tempDir('nd-notify-');
  mkdirSync(join(root, 'board'), { recursive: true });
  const file = settingsPath(root);
  const read = () => JSON.parse(readFileSync(file, 'utf8'));

  /* an ABSENT file is the defaults plus the patch, and the file it writes is
     WHOLE: a person opening it by hand sees every switch there is */
  const first = saveSettings(root, { enabled: false });
  assert.equal(first.enabled, false);
  assert.deepEqual(Object.keys(read()).sort(), ['categories', 'editor', 'enabled',
    'pausedUntil', 'quietFrom', 'quietTo', 'tray']);
  assert.deepEqual(read().categories, EIGHT());
  assert.deepEqual(read().editor, defaultEditor(), 'and the object lands whole, not by reference');

  /* ONE VALUE AT A TIME, and everything beside it stands */
  saveSettings(root, { categories: { blocking: { sound: 'Mail' } } });
  assert.equal(read().categories.blocking.sound, 'Mail');
  assert.equal(read().categories.blocking.show, true, 'the row keeps its other fields');
  assert.equal(read().categories.open.sound, 'Default', 'and the rows beside it are untouched');
  assert.equal(read().enabled, false, 'as is the write before this one');

  saveSettings(root, { quietFrom: '22:00' });
  saveSettings(root, { quietTo: '07:00' });
  assert.equal(read().quietFrom, '22:00');
  assert.equal(read().quietTo, '07:00');
  assert.equal(read().categories.blocking.sound, 'Mail');
});

test('a page write leaves a hand-added key standing, and a malformed file is one line', () => {
  const root = tempDir('nd-notify-');
  mkdirSync(join(root, 'board'), { recursive: true });
  const file = settingsPath(root);
  const read = () => JSON.parse(readFileSync(file, 'utf8'));

  /* the patch lands over the FILE's own parsed contents, so a key a person
     hand-added survives a page write */
  writeFileSync(file, JSON.stringify({
    enabled: true, tray: true, mine: 'do not eat this',
  }, null, 2) + '\n');
  saveSettings(root, { enabled: false });
  assert.equal(read().mine, 'do not eat this');
  assert.equal(read().enabled, false);

  /* THE SUPERSESSION LANDS ON THE FIRST WRITE: the three booleans seed the map
     and then go, so after this there is exactly one place a show can be read */
  writeFileSync(file, JSON.stringify({ enabled: true, woken: false, sound: false }) + '\n');
  const after = saveSettings(root, { categories: { closed: { show: false } } });
  const disk = read();
  assert.equal(disk.woken, undefined, 'the boolean is gone from the file');
  assert.equal(disk.closed, undefined);
  assert.equal(disk.sound, undefined);
  assert.equal(disk.categories.blocking.show, false, 'and its meaning is in the map');
  assert.equal(disk.categories.open.sound, 'silent');
  assert.equal(disk.categories.closed.show, false, 'with the patch over it');
  assert.deepEqual(after.categories, disk.categories, 'and the answer is what was written');

  /* a malformed file is replaced by the defaults plus the patch, with ONE line
     for the caller to log */
  writeFileSync(file, 'not json at all\n');
  const said = [];
  const back = saveSettings(root, { tray: false }, () => said.push('malformed'));
  assert.deepEqual(said, ['malformed']);
  assert.equal(read().tray, false);
  assert.deepEqual(read().categories, EIGHT());
  assert.equal(back.enabled, true, 'the defaults under the patch');
  /* an absent file is not malformed and says nothing */
  const clean = tempDir('nd-notify-');
  mkdirSync(join(clean, 'board'), { recursive: true });
  const quiet = [];
  saveSettings(clean, { enabled: true }, () => quiet.push('malformed'));
  assert.deepEqual(quiet, []);
});

/* ---- the relay, and the one path behind it ----------------------------- */

const OPEN_Q7 = { kind: 'open', id: 'Q7', name: 'store shape', blocking: false };

test('an attached tray takes the alert, and an alert no tray takes is logged and dropped', async () => {
  const relayed = notifier();
  assert.equal(await relayed.n.raise([OPEN_Q7], DEFAULTS), 1);
  assert.equal(relayed.seen.length, 1);
  assert.equal(relayed.seen[0].card, 'Q7');
  assert.ok(!relayed.log.lines.some((l) => l.includes('dropped')), relayed.log.lines.join('|'));

  /* false is no tray attached and none that could be started: the alert is
     LOST, and the log is the only place that can say so */
  const none = notifier({ pushAlert: () => false });
  assert.equal(await none.n.raise([OPEN_Q7], DEFAULTS), 1);
  assert.ok(none.log.lines.includes('notify: no tray took the alert: it was dropped'),
    none.log.lines.join('|'));
  assert.ok(none.log.lines.includes('notify: open Q7'), 'and the event is still recorded');
  for (const line of none.log.lines) assert.ok(!line.includes(SECRET), line);

  /* ONE LINE PER DROPPED ALERT: the refusal carries whether
     the SERVER already logged it, so a person who chose Exit is named once. */
  const quiet = notifier({
    pushAlert: () => ({ reason: 'the tray was exited by the person', logged: true }),
  });
  assert.equal(await quiet.n.raise([OPEN_Q7], DEFAULTS), 1);
  assert.ok(!quiet.log.lines.some((l) => l.includes('no tray took the alert')),
    quiet.log.lines.join('|'));
  assert.ok(quiet.log.lines.includes('notify: open Q7'), 'and the event is still recorded');
  /* a refusal the server did NOT log is this half's line to write */
  const said = notifier({ pushAlert: () => ({ reason: 'no tray attached' }) });
  assert.equal(await said.n.raise([OPEN_Q7], DEFAULTS), 1);
  assert.ok(said.log.lines.includes('notify: no tray took the alert: it was dropped'),
    said.log.lines.join('|'));
});

/* ---- the work half: the relay, the ensure, and the drop ---------------- */

/* ONE fake board per case, on a port the OS hands out, closed through `t.after`. A
   LISTEN THAT FAILS REJECTS: unhandled it would be an uncaught exception and a
   promise that never settled, which is a hang. */
function fakeBoard(handler, port) {
  return new Promise((resolve, reject) => {
    const srv = createServer(handler);
    srv.on('error', reject);
    srv.listen(port === undefined ? 0 : port, '127.0.0.1', () => resolve({
      port: srv.address().port,
      close: () => new Promise((done) => srv.close(done)),
    }));
  });
}

/* AND EVERY CASE THAT OPENS ONE IS BOUND: a failed assert would leave a listening
   server, so a red case would become a suite that sat for ever. A bound on a case is
   not a timed pass. */
const BOUND = { timeout: 60000 };

/* A board that answers the ping the way the real one does (204 with the version
   header the ensure's probe reads) and records every alert posted to it. */
function boardOf(seen, code) {
  return (req, res) => {
    if (String(req.url).endsWith('/ping')) {
      req.resume();
      res.writeHead(204, { 'x-askerdo-board': '9.9.9' });
      return res.end();
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; });
    return req.on('end', () => {
      seen.push({ method: req.method, url: req.url, type: req.headers['content-type'], body });
      res.writeHead(typeof code === 'function' ? code() : code);
      res.end();
    });
  };
}

/* The work half with its relay pointed at a fake board: the answer lands one
   loopback round trip after raise() returned, because the verb never waits for
   it. The ensure is a FAKE by default, so no case here starts a server. */
function workNotifier(over = {}) {
  const root = over.root || tempDir('nd-notify-');
  mkdirSync(join(root, 'board'), { recursive: true });
  writeFileSync(settingsPath(root), JSON.stringify(DEFAULTS) + '\n');
  const log = over.log || fakeLog();
  const pending = [];
  const ensured = [];
  const w = createWorkNotifier({
    root,
    port: over.port,
    secret: SECRET,
    platform: over.platform || 'win32',
    relayMs: over.relayMs,
    ensureWaitMs: over.ensureWaitMs,
    ensureStepMs: over.ensureStepMs,
    ensure: over.ensure === undefined ? (dir) => { ensured.push(dir); } : over.ensure,
    ping: over.ping,
    settled: (p) => pending.push(p),
    /* the injected clock the quiet-hours gate reads on this half too */
    now: over.now || (() => new Date(2026, 7, 21, 12, 0, 0)),
    log,
  });
  const settle = async () => {
    while (pending.length) await pending.shift();
  };
  return { w, root, log, settle, ensured };
}

const ENDING = { id: 'T-1', name: 'counter rebuild', ending: 'done' };

/* THE WORK HALF KEEPS THE SAME GATE ORDER, in the same words: the master
   switch, then the quiet-hours window, then this ending's own row. */
test('the work half places every ending on a row, and the row decides the alert', BOUND, async (t) => {
  const cases = [
    [{ id: 'T-1', name: 'x', ending: 'done' }, 'task-completed'],
    [{ id: 'T-1', name: 'x', ending: 'dropped' }, 'task-dropped'],
    [{ id: 'P-1', name: 'x', ending: 'closed' }, 'plan-closed'],
    [{ id: 'WS-1', name: 'x', ending: 'closed' }, 'plan-closed'],
  ];
  for (const [ev, cat] of cases) {
    /* the row switched off is an alert that was never built: no relay, no line */
    const off = workNotifier({ port: 1 });
    writeFileSync(settingsPath(off.root), JSON.stringify({
      enabled: true, categories: { [cat]: { show: false } },
    }) + '\n');
    assert.equal(off.w.raise(ev), 0, cat);
    await off.settle();
    assert.deepEqual(off.log.lines, [], cat);

    /* and the row's own sound is what the alert carries, on the record's card */
    const seen = [];
    const board = await fakeBoard(boardOf(seen, 204));
    t.after(() => board.close());
    const on = workNotifier({ port: board.port });
    writeFileSync(settingsPath(on.root), JSON.stringify({
      enabled: true, categories: { [cat]: { sound: 'Mail' } },
    }) + '\n');
    assert.equal(on.w.raise(ev), 1, cat);
    await on.settle();
    const sent = JSON.parse(seen[0].body).alert;
    assert.equal(sent.sound, 'Mail', cat);
    assert.equal(sent.card, ev.id, cat);
    await board.close();
  }
  /* one row off does not silence its neighbour */
  const seen = [];
  const board = await fakeBoard(boardOf(seen, 204));
  t.after(() => board.close());
  const w = workNotifier({ port: board.port });
  writeFileSync(settingsPath(w.root), JSON.stringify({
    enabled: true, categories: { 'task-completed': { show: false } },
  }) + '\n');
  assert.equal(w.w.raise({ id: 'T-1', name: 'x', ending: 'done' }), 0);
  assert.equal(w.w.raise({ id: 'T-1', name: 'x', ending: 'dropped' }), 1);
  await w.settle();
  assert.equal(seen.length, 1);
  await board.close();
});

/* THE CLI'S OWN ENSURE, so the CLI starts a tray that is not running: a REFUSED
   connection is the one answer with a next step, and the ensure here stands in by
   listening on the port the relay was refused on. */
test('a refused relay runs the ensure, waits for the real ping, and relays once more', BOUND, async (t) => {
  const seen = [];
  const handler = boardOf(seen, 204);
  /* nothing listens there until the ensure does */
  const port = await quietPort();

  let live = null;
  /* the board the ensure brings up is the case's too, and it is opened deep inside
     production's own path, so the cleanup is registered for it before it exists. */
  t.after(() => (live ? live.close() : undefined));
  const ensured = [];
  const ensure = async (dir) => {
    ensured.push(dir);
    live = await fakeBoard(handler, port);
  };
  const { w, root, log, settle } = workNotifier({
    port, ensure, ensureWaitMs: 3000, ensureStepMs: 20,
  });
  assert.equal(w.raise(ENDING), 1);
  await settle();
  assert.deepEqual(ensured, [root], 'the ensure is handed the store root, once');
  assert.equal(seen.length, 1, 'the alert landed on the far side of the ensure');
  assert.equal(seen[0].url, '/' + SECRET + '/api/relay');
  assert.deepEqual(log.lines, ['notify: work done T-1']);
  /* the shipped budget is the contract one, and the poll's step with it: 700
     rather than 1000 because the verb's exit is bounded by ONE SECOND, and 700
     plus the second relay's own 300 cap stays inside it on the refused path. */
  assert.equal(ENSURE_WAIT_MS, 700);
  assert.equal(ENSURE_STEP_MS, 100);
  assert.ok(ENSURE_WAIT_MS + RELAY_MS <= 1000, 'the refused path can outrun the Intent');
  if (live) await live.close();
});

/* ---- the pause (the tray menu) ------------------------------------ */

const CLOCK = (y, mo, d, h, mi) => () => new Date(y, mo, d, h, mi, 0);

/* THE VERB RESOLVED INTO A VALUE, against an injected clock and through the
   store's ONE stamp format. No new time vocabulary anywhere. */
test('pauseUntil turns each token into a value off the injected clock', () => {
  const at = new Date(2026, 8, 9, 14, 40, 0);
  /* an hour is now plus 3600000, to the second */
  const hour = pauseUntil(at, 'hour');
  assert.match(hour, /^2026-09-09T15:40:00[+-]\d\d:\d\d$/, hour);
  /* tomorrow is 07:00 on the NEXT calendar day, always */
  const tomorrow = pauseUntil(at, 'tomorrow');
  assert.match(tomorrow, /^2026-09-10T07:00:00[+-]\d\d:\d\d$/, tomorrow);
  /* the token and the empty string pass through as themselves */
  assert.equal(pauseUntil(at, 'until-resume'), 'until-resume');
  assert.equal(pauseUntil(at, ''), '');
  /* anything else resolves to no pause rather than to a guess */
  for (const junk of ['week', 'HOUR', 'tomorrow ', null, undefined, 3, {}]) {
    assert.equal(pauseUntil(at, junk), '', String(junk));
  }
});

test('the pause gates the question half, before the quiet hours are read', async () => {
  const at = CLOCK(2026, 8, 9, 14, 40);
  const stamp = pauseUntil(at(), 'hour');
  const ev = [{ kind: 'open', id: 'Q7', name: 'x', blocking: true }];

  const held = notifier({ now: at });
  assert.equal(await held.n.raise(ev, { ...DEFAULTS, pausedUntil: stamp }), 0);
  assert.equal(held.seen.length, 0, 'nothing was built, let alone offered');

  const forever = notifier({ now: at });
  assert.equal(await forever.n.raise(ev, { ...DEFAULTS, pausedUntil: 'until-resume' }), 0);
  assert.equal(forever.seen.length, 0);

  /* a LAPSED stamp and an empty one do not gate */
  const after = notifier({ now: CLOCK(2026, 8, 9, 16, 0) });
  assert.equal(await after.n.raise(ev, { ...DEFAULTS, pausedUntil: stamp }), 1);
  const none = notifier({ now: at });
  assert.equal(await none.n.raise(ev, { ...DEFAULTS, pausedUntil: '' }), 1);

  /* THE GATE'S PLACE IN THE ORDER: what is pinned is that the pause alone
     suppresses at an hour the quiet hours leave open, because the two cannot be
     told apart from the outside; second is why Pause reads in the log line. */
  const outside = notifier({ now: at });
  assert.equal(await outside.n.raise(ev, {
    ...DEFAULTS, pausedUntil: stamp, quietFrom: '22:00', quietTo: '07:00',
  }), 0, 'the pause holds at midday, which the window does not');
  assert.equal(outside.seen.length, 0);

  /* it applies to EVERY category, the blocking one included, and to the
     collapse summary a burst over the cap would raise */
  const burst = notifier({ now: at });
  const many = [];
  for (let i = 1; i <= 7; i++) many.push({ kind: 'open', id: 'Q' + i, name: 'x', blocking: i === 1 });
  assert.equal(await burst.n.raise(many, { ...DEFAULTS, pausedUntil: 'until-resume' }), 0);
  assert.equal(burst.seen.length, 0, 'not even the collapse summary');
});

/* ---- the names and the pick the tray cards draw ----------- */

test('the question watcher sends names and the pick with the alert; an answer sends no pick', async () => {
  const alerts = [];
  const { n } = notifier({ pushAlert: (alert) => { alerts.push(alert); return true; } });
  const entries = [{ id: 'Q7', project: 'Tidewatch', projectDir: 'C:/Demo/tidewatch',
    workstream: 'WS-11', gates: ['T-307'], pick: '7a',
    options: [{ type: '7a', option: 'Names on the card', getsYou: '', costsYou: '' }] }];
  const events = enrichEvents([
    { kind: 'open', id: 'Q7', name: 'store shape', blocking: true },
    { kind: 'closed', id: 'Q7', name: 'store shape', status: 'answered' },
    { kind: 'open', id: 'Q8', name: 'no entry', blocking: false },
  ], entries, { 'WS-11': 'the board', 'T-307': 'tray cards' }, {});
  await n.raise(events, DEFAULTS);
  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].kind, 'blocker');
  assert.deepEqual(alerts[0].whereNames, { project: 'Tidewatch', workstream: 'the board', holds: 'tray cards' });
  assert.equal(alerts[0].pick, 'Names on the card');
  assert.equal(alerts[0].where, attributionOf(events[0]), 'where stays for an older exe');
  assert.equal(alerts[1].kind, 'answer');
  assert.deepEqual(alerts[1].whereNames, { project: 'Tidewatch', workstream: 'the board' });
  assert.equal('pick' in alerts[1], false, 'an answer shows no pick');
  /* nothing known is the alert it always was */
  assert.deepEqual(Object.keys(alerts[2]).sort(),
    ['blocking', 'card', 'files', 'kind', 'sound', 'title', 'where']);
});
