/* One T3 thread's reader (docs/t3/one-owner.md, "What verify() guards today, and what guards it after") on a real
   board and local server. T3's rows are made up. A press on a changed question or a lost track is in t3-thread.test.mjs. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { seal } from '../server/notify/seal.mjs';
import { board, call, close, follow, home, newTrack, takeByConnection, thread } from '../integration/t3/lab/thread-fixture.mjs';

after(close);
async function held(t, driver, extra) {
  const chat = thread(driver), track = await newTrack();
  await takeByConnection(chat, track);
  const r = await follow(chat, extra);
  t.after(r.stop);
  assert.ok(await r.until(() => r.pairs.length === 1), r.said.join('\n'));
  await r.pass();
  return { chat, track, r, shows: async () => { await r.pass(); return (await r.look()).track?.id ?? null; } };
}

test('a thread keeps its track through a new session, provider and folder, and its checks start over on the current one', async (t) => {
  const made = [];
  const part = (kind) => ({ seen }) => {
    const one = { kind, native: seen.nativeId, closed: false, close() { one.closed = true; }, cancel() {}, update() {}, stand() {}, installed: () => true };
    made.push(one);
    return one;
  };
  const { chat, track, r, shows } = await held(t, 'codex', { createGuard: part('guard'), ownerParts: { guard: {} } });
  const changes = {
    'a new session': () => { chat.native += '-b'; },
    'another folder': () => { chat.cwd = join(home, chat.id + '-tree'); mkdirSync(chat.cwd); },
    'another provider': () => { chat.driver = 'claudeAgent'; chat.native += '-claude'; chat.providerSession = 's3'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const before = r.pairs.length, old = [...made];
    change();
    await r.pass();
    assert.ok(await r.until(() => r.pairs.length > before), name + ': ' + r.said.join('\n'));
    assert.equal(await shows(), track, name);
    const { t3 } = await r.look();
    assert.deepEqual([t3.folder, t3.provider], [chat.cwd, chat.driver], name);
    assert.ok(old.length && old.every((x) => x.closed), name + ' leaves a check on the earlier session');
    const now = made.filter((x) => !x.closed);
    assert.deepEqual(now.map((x) => x.kind).sort(), ['guard'], name);
    assert.ok(now.every((x) => x.native === chat.native), name);
  }
});

test('nothing is read from another thread, a delegate or a switch half way', async (t) => {
  const { chat, track, r, shows } = await held(t, 'claudeAgent');
  const rows = chat.rows, other = thread('claudeAgent');
  for (const [name, bad] of [['another thread', () => other.rows()],
    ['no current leg', () => { const v = rows(); v.thread.activeProviderThreadId = 'leg-coming'; return v; }],
    ['two legs', () => { const v = rows(); v.providerThreads.push({ ...v.providerThreads[0] }); return v; }]]) {
    const before = r.pairs.length, was = (await r.look()).t3;
    chat.rows = bad;
    await r.pass();
    assert.equal(await r.until(() => r.pairs.length > before, 300), false, name);
    const view = await r.look();
    assert.deepEqual([view.track?.id, view.t3], [track, was], name + ' changes nothing the panel shows');
    chat.rows = rows;
    assert.ok(await r.until(() => r.pairs.length > before), name + ': ' + r.said.join('\n'));
  }
  assert.equal(await shows(), track);
  const delegate = await follow({ ...chat, id: 'thread:delegated-task:' + chat.id });
  assert.equal(await delegate.over, 'ended');
});

test('a thread that lost, finished or handed off its track goes on with its project page and takes the next one by itself', async (t) => {
  const { track, chat, r, shows } = await held(t, 'claudeAgent');
  await call('takeOver', { track, session: 'someone-else', reason: 'sample' }, { session: 'someone-else' });
  await r.pass();
  assert.ok(await r.until(async () => await shows() === null && r.pairs.length === 2), r.said.join('\n'));
  assert.equal((await r.look()).over.reason, 'taken');
  /* a pickup saved by the server or the thread itself: the reader only notices it */
  const next = await newTrack();
  await takeByConnection(chat, next);
  assert.ok(await r.until(async () => await shows() === next && r.pairs.length === 3), r.said.join('\n'));
  /* the same thread takes its track again: a newer lease is read, not an end */
  const session = chat.session();
  await call('releaseLease', { track: next, session }, { session });
  await takeByConnection(chat, next);
  assert.equal(await shows(), next);
  assert.equal(r.ended, undefined);
});

test('a failed read is tried again, and only the user or T3 access withdrawn ends the reader', async (t) => {
  const { track, r, shows } = await held(t, 'claudeAgent');
  for (const fault of [Object.assign(new Error('away'), { code: 'T3_OFFLINE' }), new Error('an odd row')]) {
    r.fault = fault;
    await r.pass();
    assert.equal(await shows(), track, 'the last known track stays');
    r.fault = undefined;
    assert.ok(await r.until(async () => { const was = (await r.look()).at.t3; await r.pass(); return (await r.look()).at.t3 > was; }), r.said.join('\n'));
  }
  assert.equal(r.ended, undefined);
  r.fault = Object.assign(new Error('T3 read access revoked'), { end: 'refused', withdrawn: true, tell: 'Access was withdrawn.' });
  await r.pass();
  assert.equal(await r.over, 'ended');
  assert.equal((await r.look()).track?.id, track, 'the track stays on screen');
  const again = await held(t, 'claudeAgent');
  assert.equal(await again.r.stop(), 'stopped');
});

// T3 itself, as far as the reader goes: its address, the grants it lists, and one thread's rows over its socket.
async function localT3(t, rows) {
  const http = createServer((req, res) => res.end(JSON.stringify(req.url === '/api/auth/session'
    ? { authenticated: true, sessionMethod: 'bearer-access-token', permissions: ['orchestration:read'] }
    : { environmentId: 'lab', orchestrationProtocolVersion: 2 })));
  await new Promise((ok) => http.listen(0, '127.0.0.1', ok));
  t.after(() => http.close());
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = Object.assign(new EventTarget(), { close() {} });
    socket.send = (message) => {
      const { id, payload } = JSON.parse(message);
      const value = Object.fromEntries(Object.entries(rows()).map(([k, v]) => [k, Array.isArray(v) && !payload.fields?.includes(k) ? [] : v]));
      queueMicrotask(() => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value } }) })));
    };
    queueMicrotask(() => socket.dispatchEvent(new Event('open')));
    return socket;
  });
  const grants = new Map();
  return { endpoint: async () => 'http://127.0.0.1:' + http.address().port, async cli(action, ...args) {
    if (action === 'list') return JSON.stringify([...grants.values()]);
    if (action === 'revoke') return void grants.delete(args[0]);
    const row = { sessionId: 'grant-' + (grants.size + 1), client: { label: args[args.indexOf('--label') + 1] }, method: 'bearer-access-token',
      scopes: ['orchestration:read'], expiresAt: new Date(Date.now() + 14 * 60000).toISOString() };
    grants.set(row.sessionId, row);
    return JSON.stringify({ ...row, token: 'made-up' });
  } };
}

test('a thread that waits on the user raises one notification, taken back when it goes on, and the board knows its name', async (t) => {
  const { connectThread } = await import('../integration/t3/board-session.mjs');
  const chat = thread('claudeAgent'), session = chat.session(), iso = () => new Date().toISOString();
  const more = { runs: [], messages: [], turnItems: [], runtimeRequests: [], nodes: [], subagents: [], providerTurns: [], contextTransfers: [] };
  let title = 'Spring poster', n = 0;
  const { publicKey } = (await call('notifyView', {})).sealing;
  await call('notifyPlace', { op: 'add', place: { kind: 'webhook', name: 'Shop', wait: 5 }, events: ['needs-you'],
    keys: { url: seal(publicKey, 'webhook', 'url', 'http://127.0.0.1:9/shop') } });
  process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');
  t.after(() => { delete process.env.CLAUDE_CONFIG_DIR; });
  mkdirSync(join(home, 'claude', 'projects', 'shop'), { recursive: true });
  writeFileSync(join(home, 'claude', 'projects', 'shop', chat.native + '.jsonl'), JSON.stringify({ type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'print --key secret' } }] } }) + '\n');

  const begins = () => { const run = { id: 'run-' + ++n, ordinal: n, threadId: chat.id, status: 'running', startedAt: iso(), completedAt: null }; more.runs.push(run); return run; };
  const ends = (run, text) => {
    Object.assign(run, { status: 'completed', completedAt: iso() });
    more.messages.push({ id: 'reply-' + n, threadId: chat.id, runId: run.id, role: 'assistant', createdBy: 'agent', streaming: false, text, attachments: [], createdAt: iso() });
  };
  const t3 = await localT3(t, () => { const rows = chat.rows(); return { ...rows, ...more, checkpointScopes: [], thread: { ...rows.thread, title, activeRunId: more.runs.find((x) => x.status === 'running')?.id ?? null } }; });
  let host, missing = false, refused = 0;
  const said = [], stop = new AbortController(), directory = join(home, 'reader-notify');
  mkdirSync(directory);
  const over = connectThread({ ...t3, directory, handoffDir: directory, signal: stop.signal, selection: { environmentId: 'lab', threadId: chat.id },
    board: { boardOrigin: board.url, localServer: async () => {}, call: async (verb, ...rest) => {
      if (missing && /Alert$|^threadName$/.test(verb)) { refused += 1; throw Object.assign(new Error('the board has no verb named ' + verb), { status: 404 }); }
      return call(verb, ...rest);
    } },
    log: (line) => said.push(line), opened: (h) => { host = h; }, times: { first: 10, most: 50, offline: 50, calm: 50, look: 50 } }).catch((e) => said.push(String(e)));
  t.after(async () => { stop.abort(); await over; });
  // What the board told of this thread, oldest first, each with what became of it.
  const told = async () => (await call('notifyView', {})).sent.filter((x) => x.event === 'needs-you').reverse().map((x) => [x.title, x.to[0].why || x.to[0].how]);
  const shows = async (want) => {
    for (const end = Date.now() + 6000; ;) {
      await host?.refresh().catch(() => {});
      const now = await told();
      if (JSON.stringify(now) === JSON.stringify(want)) return;
      if (Date.now() > end) assert.deepEqual(now, want, said.join('\n'));
      await new Promise((ok) => setTimeout(ok, 20));
    }
  };
  const still = async (want) => { await shows(want); for (let i = 0; i < 3; i++) await host.refresh(); await shows(want); };

  ends(begins(), 'The draft is done.\n\n\u{1F64B} **Needs you:** Which paper for the poster?');
  const list = [['Which paper for the poster?', 'waiting']];
  await still(list);
  const name = () => board.db.prepare('SELECT name FROM thread_names WHERE session = ?').get(session)?.name;
  assert.equal(name(), 'Spring poster');

  const run = begins();
  title = 'Summer poster';
  list[0][1] = 'settled';
  await shows(list);
  assert.equal(name(), 'Summer poster');

  // A permission names the tool and never the command.
  const asks = (id, kind, call) => { more.runtimeRequests = [{ id, kind, status: 'pending', createdAt: iso(), ...(call && { nativeRequestRef: { driver: 'claudeAgent', nativeId: call } }) }]; };
  asks('r1', 'command', 'toolu_1');
  list.push(['Asks for permission to use Bash', 'waiting']);
  await still(list);
  more.turnItems.push({ id: 'item-1', threadId: chat.id, runId: run.id, type: 'user_input_request', requestId: 'r2', status: 'running', questions: [{ question: 'Matte or glossy?' }] });
  asks('r2', 'user_input');
  list[1][1] = 'settled';
  list.push(['Matte or glossy?', 'waiting']);
  await still(list);

  // The board told its own question, so the turn that ends on it raises nothing.
  const question = await call('register', { kind: 'general', name: 'The frame', ask: 'Which frame for the poster?', why: 'It decides the price.', blocking: false, project: 'Posters', projectRepo: 'example.net/shop/posters', session, track: null }, { session });
  more.runtimeRequests = [];
  ends(run, 'Asked.\n\n\u{1F64B} **Needs you:** Which frame for the poster?');
  list[2][1] = 'settled';
  await still(list);

  // A board without the verbs is asked once, and the thread stays connected.
  await call('answer', { id: question.id, note: 'Oak' }, { user: true });
  missing = true;
  ends(begins(), 'Done.\n\n\u{1F64B} **Needs you:** Which nail?');
  await still(list);
  assert.equal(refused, 1);
  assert.deepEqual(said, []);
});
