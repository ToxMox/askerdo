/* The TRAY channel's work half (spec section 8): the local board hands each
 * session-authored ending to createWorkNotifier (the polarity is local-board.test's),
 * and this file checks what the notifier does with it. Nothing here raises a real alert. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DEFAULTS, createWorkNotifier } from '../lib/notify.mjs';
import { quietPort, tempDir } from './helpers/sandbox.mjs';

function fakeLog() {
  const lines = [];
  const fn = (line) => lines.push(line);
  fn.lines = lines;
  return fn;
}

const settings = (root, cfg) => {
  mkdirSync(join(root, 'board'), { recursive: true });
  writeFileSync(join(root, 'board', 'notify.json'),
    (typeof cfg === 'string' ? cfg : JSON.stringify(cfg)) + '\n');
};

const SECRET = 'a1b2c3d4'.repeat(4);

/* Every root starts with the channel OFF, so a case that never says otherwise
   can raise nothing. */
function freshRoot(prefix = 'askerdo-toasts-') {
  const root = join(tempDir(prefix), 'askerdo');
  settings(root, { enabled: false });
  return root;
}

const channelOn = (root) => settings(root, DEFAULTS);

/* AN AVAILABLE CHANNEL AND THE BOARD IT RELAYS TO on any platform: win32 is
 * injected and the notifier pointed at a fake board. THE ENSURE IS A FAKE, or a
 * refused relay would start a real board per sandbox. `raise` is the local
 * server's call (hooks/board-server.mjs localAlerts). */
async function channel(root, over = {}) {
  const log = over.log || fakeLog();
  const pending = [];
  const ensured = [];
  const posted = [];
  const state = { code: over.code === undefined ? 204 : over.code };
  const srv = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      posted.push({ method: req.method, url: req.url, body });
      res.writeHead(state.code);
      res.end();
    });
  });
  /* THE PORT IS CLAIMED FIRST AND LISTENED ON SECOND, so a case that needs a
     port with nothing on it yet (the refused relay, and the ensure behind it)
     can hold the address and put the board there when the ensure runs. It sits
     below the ephemeral ranges, so another file's listen(0) cannot take it meanwhile. */
  const port = await quietPort();
  const listen = () => new Promise((resolve) => {
    srv.listen(port, '127.0.0.1', () => {
      srv.unref();
      resolve(true);
    });
  });
  if (over.listen !== false) await listen();
  const notify = {
    log,
    platform: over.platform || 'win32',
    ensure: over.ensure || ((dir) => { ensured.push(dir); }),
    ping: over.ping || (() => false),
    ensureWaitMs: 1,
    ensureStepMs: 1,
    relayMs: over.relayMs,
    settled: (p) => pending.push(p),
  };
  const raise = (ev) => createWorkNotifier({ root, port, secret: SECRET, ...notify }).raise(ev);
  const settle = async () => {
    while (pending.length) await pending.shift();
  };
  return { notify, raise, log, settle, posted, ensured, state, port, listen };
}

/* The alert that landed on the fake board, the one field the relay route carries. */
function alertOf(hit) {
  const sent = JSON.parse(hit.body);
  assert.deepEqual(Object.keys(sent), ['alert'], 'the relay body is the alert alone');
  assert.equal(sent.alert.blocking, false, 'a work ending never blocks');
  assert.equal(sent.alert.files, true);
  return sent.alert;
}

const cards = (posted) => posted.map((hit) => alertOf(hit).card);

/* The events the local board hands over (lib/local-board.mjs deliver). */
const TASK = { id: 'T-1', name: 'counter rebuild', workstream: 'WS-1' };
const WS = { id: 'WS-1', name: 'work system build' };
const done = (over = {}) => ({ ...TASK, ending: 'done', ...over });
const closed = (over = {}) => ({ ...WS, ending: 'closed', ...over });

/* ---- the card ---------------------------------------------------------- */

test('the card names the ended record, its ending and its workstream, with the row sound', async () => {
  const root = freshRoot();
  channelOn(root);
  const { raise, posted, settle } = await channel(root);
  raise({ id: 'T-2', name: 'unscoped', ending: 'dropped' });
  raise(done({ workstreamName: 'work system build' }));
  raise(closed({ outcome: 'completed' }));
  await settle();

  const sent = posted.map(alertOf);
  /* the record's own card: a click lands on the thing that ended */
  assert.deepEqual(sent.map((a) => a.card), ['T-2', 'T-1', 'WS-1']);
  assert.deepEqual(sent.map((a) => a.kind), ['dropped', 'done', 'closed']);
  assert.ok(sent[1].title.includes('counter rebuild'), sent[1].title);
  assert.ok(sent[2].title.includes('completed'), 'a close carries its outcome');
  /* the workstream rides the where line; a record without one loses the clause,
     and a workstream's own close names no workstream: it IS one */
  assert.ok(!sent[0].where.includes('WS-'), sent[0].where);
  assert.ok(sent[1].where.includes('WS-1'), sent[1].where);
  assert.ok(sent.every((a) => a.sound === 'Default'));
});

/* THE ROW'S OWN SHOW, in the gate order the question half keeps: after the
   master switch, after the quiet hours, before the card is built. */
test('a work row switched off drops its own ending and no other', async () => {
  const root = freshRoot();
  const { raise, posted, settle } = await channel(root);
  settings(root, { enabled: true, categories: { 'task-completed': { show: false } } });

  assert.equal(raise(done()), 0);
  await settle();
  assert.equal(posted.length, 0, 'the row said no before the card was built');

  raise(closed());
  await settle();
  assert.deepEqual(cards(posted), ['WS-1'], 'the row beside it is untouched');
});

/* THE PAUSE GATES THE WORK HALF TOO, on one gate order honoured by both halves. */
test('a pause silences the work half, and a resume lets it through again', async () => {
  const root = freshRoot();
  const { raise, posted, settle } = await channel(root);
  settings(root, { ...DEFAULTS, pausedUntil: 'until-resume' });

  raise(done());
  raise(closed());
  await settle();
  assert.equal(posted.length, 0, 'a pause is the whole channel, both halves of it');

  /* the settings are re-read per raise, so a resume takes effect at the next
     ending with nothing to restart */
  settings(root, { ...DEFAULTS, pausedUntil: '' });
  raise(closed());
  await settle();
  assert.equal(posted.length, 1);

  /* a LAPSED stamp does not gate either: it simply stops suppressing */
  settings(root, { ...DEFAULTS, pausedUntil: '2020-01-01T00:00:00+00:00' });
  raise(done({ id: 'T-2', name: 'a second task' }));
  await settle();
  assert.equal(posted.length, 2, 'a stamp in the past is off');
});

/* ---- the relay seam and its fail-open posture -------------------------- */

/* A refused connection is nothing listening on the board's port, the one answer with
   a next step, so the raise runs the SessionStart ensure and relays once more. */
test('a refused relay runs the ensure once, and relays again when the board answers', async () => {
  const root = freshRoot();
  channelOn(root);
  const { notify, raise, posted, log, settle, ensured, listen } = await channel(root, { listen: false });
  let asked = 0;
  let up = false;
  notify.ensure = (dir) => {
    ensured.push(dir);
    /* the stand-in for a detached board coming up on the port: production
       spawns one, this listens. NOT awaited, exactly as the real ensure is not. */
    return listen().then(() => { up = true; });
  };
  notify.ping = () => { asked += 1; return up; };
  notify.ensureWaitMs = 200;
  notify.ensureStepMs = 1;

  raise(closed());
  await settle();

  assert.deepEqual(ensured, [root], 'the ensure is handed the root, once');
  assert.ok(asked >= 1, 'and the ping is what says the board is up');
  assert.deepEqual(cards(posted), ['WS-1'], 'the alert landed on the far side of the ensure');
  assert.equal(log.lines.length, 1);
  assert.ok(!log.lines[0].includes('dropped'), log.lines[0]);
});
