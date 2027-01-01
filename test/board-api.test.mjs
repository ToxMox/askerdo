/* The board server's API and event stream, over a real socket on
   127.0.0.1: what a PC hits when it writes, reconnects or signs in the phone. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { childEnv, tempDir } from './helpers/sandbox.mjs';
import { runCli } from './helpers/cli.mjs';
import { createBoardTools } from '../lib/board-tools.mjs';

process.removeAllListeners('warning');
const { boardCall, boardEvents, boardJoin, boardJoinCode, boardLoginLink, boardRequest, lanAddresses, loginUrl, phoneUrl, reachableUrl, startBoard } = await import('../lib/board-call.mjs');
const { newToken, revokeToken } = await import('../server/api.mjs');
const { dataDir, storeRoot } = await import('../lib/node-helpers.mjs');
const { hostDir } = await import('../lib/board-host.mjs');
const { PROTOCOL } = await import('../server/paths.mjs');

process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-store-');

function useBoard(b) {
  process.env.ASKERDO_BOARD_URL = b.url;
  process.env.ASKERDO_BOARD_TOKEN = b.token;
}

function raw(url, headers = {}) {
  return new Promise((ok, fail) => {
    request(url, { headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', fail).end();
  });
}

async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const lastSeq = (db) => db.prepare('SELECT max(seq) AS s FROM activity').get().s;

test('a verb over HTTP with a device token writes and reads back; no token or a revoked one is refused', async () => {
  const b = await startBoard();
  try {
    useBoard(b);
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' }, { session: 's1' });
    assert.equal((await boardCall('readRecord', ws.id)).name, 'Board');
    const row = b.db.prepare('SELECT pc, actor FROM activity ORDER BY seq DESC LIMIT 1').get();
    assert.deepEqual([row.pc, row.actor], ['test', 'session:s1'], 'the PC comes from the token, the session from the body');

    /* the workstream view in one read, each task with its position for the layout */
    const tr = await boardCall('newTrack', { name: 'Line', workstream: ws.id });
    await boardCall('capture', { track: tr.id, name: 'First' });
    await boardCall('capture', { track: tr.id, name: 'Second' });
    const view = await boardRequest('GET', '/api/v1/workstreams/' + ws.id);
    const pos = view.tracks[0].tasks.map((t) => t.position);
    assert.ok(pos.length === 2 && pos[0] < pos[1]);

    const verb = '/api/v1/verbs/listWork';
    await assert.rejects(boardRequest('POST', verb, { input: { kind: 'task' } }, { url: b.url, token: '' }), { status: 401 });
    const other = newToken(b.db, 'pc2');
    assert.ok(Array.isArray(await boardRequest('POST', verb, { input: { kind: 'task' } }, { url: b.url, token: other.token })));
    revokeToken(b.db, 'pc2');
    await assert.rejects(boardRequest('POST', verb, { input: { kind: 'task' } }, { url: b.url, token: other.token }), { status: 401 });
  } finally { await b.close(); }
});

test('a PC on another protocol is refused with words naming the side to update and how, and /health names the protocol', async () => {
  const b = await startBoard();
  try {
    const ask = async (v) => {
      const r = await raw(b.url + '/api/v1/snapshot', { authorization: 'Bearer ' + b.token, 'x-askerdo-protocol': String(v) });
      return { status: r.status, body: JSON.parse(r.body), raw: r.body };
    };
    const newer = await ask(PROTOCOL + 1);
    const older = await ask(PROTOCOL - 1);
    assert.deepEqual([newer.status, older.status], [426, 426]);
    assert.equal(newer.body.data.protocol, PROTOCOL, 'a newer PC words it from its own side');
    assert.match(newer.body.error, /board server/);
    assert.match(older.body.error, /claude plugin update askerdo/, 'an older PC shows these words as they come');
    assert.doesNotMatch(newer.raw + older.raw, /at .*\.mjs/, 'never a stack');
    assert.equal(JSON.parse((await raw(b.url + '/health')).body).protocol, PROTOCOL, 'askerdo status compares this');
  } finally { await b.close(); }
});

test('a to do still reaches the user through a board, and to a caller, from before the kind: a general question with its two answers', async () => {
  const b = await startBoard();
  const before = { 'content-type': 'application/json', 'x-askerdo-protocol': String(PROTOCOL) };
  /* the board as it was: the same one behind a door that refuses the kind in the older board's words */
  const old = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (/"kind":"todo"/.test(body)) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'kind is one of look, choice, go or general', name: 'UsageError' })); }
    if (/takeBack/.test(req.url) && /held/.test(body)) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'T-1 waits on Q1, so taking it back would let it start', name: 'UsageError' })); }
    const up = await fetch(b.url + req.url, { method: req.method, headers: { ...before, authorization: req.headers.authorization }, ...(body && { body }) });
    res.writeHead(up.status, { 'content-type': 'application/json' });
    res.end((await up.text()).replaceAll(/,?"noGo":true/g, ''));
  });
  await new Promise((r) => old.listen(0, '127.0.0.1', r));
  try {
    const todo = { kind: 'todo', name: 'store sign-in', ask: 'Can you sign in to the store?', blocking: false, projectDir: '/r', session: 's1', where: 'The store page', steps: ['Sign in', 'Accept the terms'] };
    const env = { ...childEnv(), ASKERDO_BOARD_URL: 'http://127.0.0.1:' + old.address().port, ASKERDO_BOARD_TOKEN: b.token };
    /* asked with the ask tool, so its pasted block is read too */
    let run;
    const tools = createBoardTools({ sid: async () => 's1', held: async () => null, project: async () => ({ projectDir: '/r' }), cli: async (argv, input) => { run = await runCli(argv, { input, env }); return { ...run, ok: run.code === 0, json: run.code ? null : JSON.parse(run.out) }; } });
    const { session, projectDir, ...asked } = todo;
    const told = await tools.ask(asked);
    assert.equal(run.code, 0, run.err);
    useBoard(b);
    const read = (q) => [q.kind, q.options.map((o) => o.type), q.shape.steps.length], kept = await boardCall('show', { id: JSON.parse(run.out).id });
    assert.deepEqual(read(kept), ['general', ['a', 'b'], 2]);
    /* there any answer lets go, so neither the card nor the block says that it goes on waiting */
    const wrong = kept.options[1].then ?? kept.options[1].getsYou;
    assert.doesNotMatch(wrong, /goes on waiting/);
    assert.ok(told.result.includes(wrong), told.result);

    /* taking back there: a go gives no go, and one seen done that work waits on says who can let it go on */
    const go = await boardCall('register', { kind: 'go', name: 'publish it', ask: 'Shall I publish it?', blocking: false, projectDir: '/r', session: 's1', pick: null, runs: [{ step: 'Publish' }],
      options: [{ type: 'a', option: 'Go', then: 'it goes out' }, { type: 'b', option: 'Hold', then: 'nothing happens' }] }, { session: 's1' }, { strict: true });
    const back = (id, reason, ...more) => runCli(['take-back', id, '--reason', reason, '--session', 's1', ...more], { env });
    assert.match((await back(go.id, 'the plan changed')).out, /no go was given/);
    assert.match((await back(kept.id, 'held', '--done')).err, /only the user's answer lets it go on/);

    const { id } = await boardCall('register', todo, { session: 's1' }, { strict: true });
    const plain = await (await fetch(b.url + '/api/v1/verbs/show', { method: 'POST', headers: { ...before, authorization: 'Bearer ' + b.token }, body: JSON.stringify({ input: { id } }) })).json();
    assert.deepEqual([read(await boardCall('show', { id })), read(plain.result || plain)], [['todo', ['a', 'b'], 2], ['general', ['a', 'b'], 2]]);
  } finally { old.closeAllConnections(); old.close(); await b.close(); }
});

test('a PC resuming from its cursor gets exactly the missing events, in order, once, then each commit live', async () => {
  const b = await startBoard();
  const streams = [];
  try {
    useBoard(b);
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' });
    const cursor = lastSeq(b.db);
    await boardCall('createRecord', { kind: 'task', name: 'One', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    await boardCall('createRecord', { kind: 'task', name: 'Two', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    const missed = b.db.prepare('SELECT seq FROM activity WHERE seq > ? ORDER BY seq').all(cursor).map((r) => r.seq);

    const got = [];
    streams.push(boardEvents({ after: cursor, onEvent: (name, data, id) => { if (name !== 'ping' && name !== 'board') got.push({ name, id, data }); } }));
    await until(() => got.length >= missed.length);
    await boardCall('createRecord', { kind: 'task', name: 'Three', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    const all = b.db.prepare('SELECT seq FROM activity WHERE seq > ? ORDER BY seq').all(cursor).map((r) => r.seq);
    await until(() => got.length >= all.length);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(got.map((e) => e.id), all, 'each missing row once, in order, then the live one');
    assert.ok(got.every((e) => e.name === 'activity'));
    const three = got[got.length - 1].data.head;
    assert.deepEqual([three.kind, three.title, three.status], ['task', 'Three', 'open']);
    assert.equal(three.body, undefined);

    /* no cursor: the working set first, stamped with the sequence to resume from */
    const fresh = [];
    streams.push(boardEvents({ onEvent: (name, data, id) => fresh.push({ name, id, data }) }));
    await until(() => fresh.length >= 2);
    /* each connection names the board's version first, the plugin's it was built from */
    const version = JSON.parse(readFileSync(join(import.meta.dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
    assert.deepEqual([fresh[0].name, fresh[0].data.version, fresh[0].id], ['board', version, undefined]);
    assert.equal(fresh[1].name, 'snapshot');
    assert.equal(fresh[1].id, lastSeq(b.db));
    assert.equal(JSON.parse((await raw(b.url + '/health')).body).version, version, '/health says it too');
    const both = await runCli(['--version', '--json'], { env: { ...childEnv(), ASKERDO_BOARD_URL: b.url } });
    assert.deepEqual([both.code, JSON.parse(both.out).pc, JSON.parse(both.out).board.version], [0, version, version]);
    /* /health names the checkout's stamp; a board built with none reads as unknown and fails nothing */
    const stamp = (await import('../server/version.mjs')).boardCommit();
    assert.equal(JSON.parse((await raw(b.url + '/health')).body).commit, stamp);
    if (stamp === null) assert.deepEqual([JSON.parse(both.out).board.commitState, JSON.parse(both.out).behind], ['unknown', null]);
    /* a board that does not answer is said, and the command still succeeds */
    const gone = await runCli(['--version', '--json'], { env: { ...childEnv(), ASKERDO_BOARD_URL: 'http://127.0.0.1:9' } });
    assert.deepEqual([gone.code, JSON.parse(gone.out).board.answering], [0, false]);
    /* backup on a PC that does not host the board names the container the board reports
       (the Unraid app's AskerDo), and askerdo for a board that reports none */
    const unraid = await startBoard({ container: 'AskerDo' });
    try {
      for (const [url, name] of [[b.url, 'askerdo'], [unraid.url, 'AskerDo']]) {
        const r = await runCli(['backup'], { env: { ...childEnv(), ASKERDO_BOARD_URL: url } });
        assert.ok(r.code !== 0 && r.err.includes('docker exec ' + name + ' node'), r.err);
      }
    } finally {
      await unraid.close();
    }
  } finally {
    for (const s of streams) s.close();
    await b.close();
  }
});

test('a login link sets the web cookie once and never again; a page without it, or after a revoke, is the sign-in page', async () => {
  const b = await startBoard();
  try {
    useBoard(b);
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Lighthouse rebuild', description: 'One board.' });
    const out = await raw(b.url + '/r/' + ws.id);
    assert.equal(out.status, 401);
    assert.match(out.headers['content-type'], /html/);
    assert.doesNotMatch(out.body, /Lighthouse rebuild/, 'no board data before sign-in');
    const link = await boardLoginLink('/r/T-1', { url: b.url, token: b.token });
    const first = await raw(link.url);
    assert.equal(first.status, 302);
    assert.equal(first.headers.location, '/r/T-1');
    const cookie = String(first.headers['set-cookie']).split(';')[0];
    const read = await raw(b.url + '/api/v1/snapshot', { cookie, 'x-askerdo-protocol': String(PROTOCOL) });
    assert.equal(read.status, 200);
    assert.match((await raw(b.url + '/r/' + ws.id, { cookie })).body, /Lighthouse rebuild/);
    assert.equal((await raw(link.url)).status, 410);

    /* a phone opens no loopback or bare PC name: the code goes by this PC's LAN IPv4 the board
       answers on (a VM adapter's skipped), a bare name by an IPv4 it resolves to that the board answers
       on (link-local and a VM subnet's skipped), else by the LAN one; with none, no code */
    const nets = { 'VMware Network Adapter VMnet8': [{ family: 'IPv4', address: '172.20.80.1', netmask: '255.255.255.0', internal: false }],
      Ethernet: [{ family: 'IPv4', address: '172.16.0.7', internal: false }, { family: 'IPv4', address: '10.0.1.20', internal: false }] };
    const resolved = [{ address: '169.254.83.107' }, { address: '172.20.80.5' }, { address: '10.0.1.9' }];
    const at = (ok) => ({ nets, lookup: async () => resolved, answers: async (u) => ok.includes(new URL(u).hostname) });
    assert.equal(await phoneUrl('http://127.0.0.1:7777', at(['172.16.0.7', '10.0.1.20'])), 'http://10.0.1.20:7777');
    assert.equal(await phoneUrl('http://localhost:7777', at([])), null);
    assert.equal(await phoneUrl('http://boxpc:7777', at(['169.254.83.107', '172.20.80.5', '10.0.1.9', '10.0.1.20'])), 'http://10.0.1.9:7777');
    assert.equal(await phoneUrl('http://boxpc:7777', at(['169.254.83.107', '172.20.80.5', '10.0.1.20'])), 'http://10.0.1.20:7777');
    assert.equal(await phoneUrl('https://board.example.net', at([])), 'https://board.example.net');
    /* a join line takes the same pick, and this PC's name only when the board answers on no LAN address */
    assert.equal(await reachableUrl('http://127.0.0.1:7777', { ...at(['172.16.0.7', '10.0.1.20']), host: 'boxpc' }), 'http://10.0.1.20:7777');
    assert.equal(await reachableUrl('http://localhost:7777', { ...at([]), host: 'boxpc' }), 'http://boxpc:7777');
    assert.equal(await reachableUrl('https://board.example.net', { ...at([]), host: 'boxpc' }), 'https://board.example.net');
    /* a Hyper-V external switch puts the LAN address on a vEthernet adapter: the one holding the
       default route counts as the LAN when no physical adapter has a private address, WSL's never */
    const hyperv = { 'vEthernet (External)': [{ family: 'IPv4', address: '10.0.1.30', netmask: '255.255.255.0', internal: false }],
      'vEthernet (WSL (Hyper-V firewall))': [{ family: 'IPv4', address: '172.29.16.1', netmask: '255.255.240.0', internal: false }] };
    assert.deepEqual(lanAddresses(hyperv, () => '10.0.1.30'), ['10.0.1.30']);
    assert.deepEqual(lanAddresses({ ...hyperv, ...nets }, () => { throw new Error('the route is read only with no physical address'); }), ['10.0.1.20', '172.16.0.7']);
    assert.equal(await phoneUrl('http://nas:7777', { nets: hyperv, route: () => '10.0.1.30', lookup: async () => [{ address: '10.0.1.9' }], answers: async (u) => new URL(u).hostname === '10.0.1.9' }),
      'http://10.0.1.9:7777', 'a board on the switch subnet is not a VM');
    /* the link keeps the scheme and path of the address the PC called (a TLS proxy) */
    assert.equal(loginUrl('https://board.example.net/askerdo/', 'http://board.example.net/login/x?n=1'), 'https://board.example.net/askerdo/login/x?n=1');

    /* a revoked device's browser (a lost phone) is signed out with it */
    revokeToken(b.db, 'test');
    assert.equal((await raw(b.url + '/r/' + ws.id, { cookie })).status, 401);
    assert.equal((await raw(b.url + '/api/v1/snapshot', { cookie, 'x-askerdo-protocol': String(PROTOCOL) })).status, 401);
  } finally { await b.close(); }
});

test('a join code puts a new PC on the board once, within its ten minutes, under the name it was minted for, and never cuts off a PC already on it', async () => {
  const b = await startBoard();
  try {
    const minted = await boardJoinCode(undefined, { url: b.url, token: b.token });
    assert.doesNotMatch(minted.code, /[01OIL]/, 'nothing read two ways off a screen');
    /* an unnamed code refuses a name holding a live token, the minter's own included, and stays unspent */
    await assert.rejects(boardJoin(b.url, minted.code, 'test'), (e) => e.status === 403 && /--device test/.test(e.message));

    /* the first PC saves the token token new printed, and its --seed puts its options on an empty board */
    const firstEnv = { ...childEnv(), ASKERDO_SANDBOX_HOME: tempDir('askerdo-store-') };
    const firstFile = join(dataDir(firstEnv), 'config.json');
    mkdirSync(dataDir(firstEnv), { recursive: true });
    writeFileSync(firstFile, JSON.stringify({ name: 'Robin', weather: false, queue: 'text' }));
    const first = await runCli(['join', b.url, '--token', b.token, '--seed'], { env: firstEnv });
    assert.equal(first.code, 0, first.err);
    assert.ok(!first.out.includes(b.token), 'the token stays in the config');
    /* a PC already on a board hosts no second one, and the refusal writes nothing */
    const before = readFileSync(firstFile, 'utf8');
    const here = await runCli(['board', 'here', '--seed'], { env: firstEnv });
    assert.notEqual(here.code, 0);
    assert.ok(here.err.includes(b.url), here.err);
    assert.equal(readFileSync(firstFile, 'utf8'), before);
    assert.equal(existsSync(hostDir(storeRoot(undefined, firstEnv))), false);
    /* a board holding options keeps them: the seed pulls instead */
    writeFileSync(firstFile, JSON.stringify({ name: 'Someone', queue: 'text' }));
    assert.equal((await runCli(['join', b.url, '--token', b.token, '--seed'], { env: firstEnv })).code, 0);
    const firstCfg = JSON.parse(readFileSync(firstFile, 'utf8'));
    assert.deepEqual([firstCfg.weather, firstCfg.boardToken], [false, b.token]);

    /* the new PC's join pulls the options the first PC seeded, adds the board's three keys and prints no token */
    const home = tempDir('askerdo-store-');
    const env = { ...childEnv(), ASKERDO_SANDBOX_HOME: home };
    const dir = dataDir(env);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ name: 'Ada', queue: 'text' }));
    const r = await runCli(['join', b.url + '/', minted.code.toLowerCase(), '--device', 'pc2'], { env });
    assert.equal(r.code, 0, r.err);
    const cfg = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.deepEqual([cfg.weather, cfg.queue, cfg.boardUrl], [false, 'hub', b.url]);
    assert.ok(!r.out.includes(cfg.boardToken), 'the token stays in the config');
    assert.ok(Array.isArray(await boardRequest('POST', '/api/v1/verbs/listWork', { input: { kind: 'task' } }, { url: b.url, token: cfg.boardToken })));
    const line = b.db.prepare("SELECT line, pc FROM activity WHERE verb = 'join'").get();
    assert.equal(line.pc, 'pc2');
    assert.match(line.line, /"test"/, 'the line names the PC that minted the code');

    await assert.rejects(boardJoin(b.url, minted.code, 'pc3'), { status: 403 }, 'used once');
    const late = await boardJoinCode(undefined, { url: b.url, token: b.token });
    await assert.rejects(boardRequest('POST', '/api/v1/join', { code: late.code, device: 'pc3', opts: { now: Date.now() + 11 * 60000 } }, { url: b.url, token: '' }),
      { status: 403 }, 'expired');
    /* a rejoin: only a code minted for pc2's name replaces it, and its old token goes */
    const named = await boardJoinCode('pc2', { url: b.url, token: b.token });
    await assert.rejects(boardJoin(b.url, named.code, 'pc5'), { status: 403 });
    assert.equal((await boardJoin(b.url, named.code, 'pc2')).device, 'pc2');
    await assert.rejects(boardRequest('POST', '/api/v1/verbs/listWork', { input: { kind: 'task' } }, { url: b.url, token: cfg.boardToken }), { status: 401 });

    /* a code dies with its minter's token */
    const orphan = await boardJoinCode(undefined, { url: b.url, token: b.token });
    revokeToken(b.db, 'test');
    await assert.rejects(boardJoin(b.url, orphan.code, 'pc6'), { status: 403 });
  } finally { await b.close(); }
});

test('a board with no PC takes its setup code once, days later too, a restart replaces it, and a board with a PC mints none', async () => {
  const { newSetupCode } = await import('../server/api.mjs');
  const b = await startBoard();
  const join = (code, device, later = 0) => boardRequest('POST', '/api/v1/join', { code, device, opts: { now: Date.now() + later } }, { url: b.url, token: '' });
  try {
    assert.equal(newSetupCode(b.db), null, 'a board with a device mints none');
    revokeToken(b.db, 'test');
    const old = newSetupCode(b.db);
    const setup = newSetupCode(b.db);
    await assert.rejects(join(old.code, 'first'), { status: 403 }, 'a restart replaced it');
    assert.equal((await join(setup.code, 'first', 3 * 86400000)).device, 'first', 'it outlives the ten minutes of a join code');
    await assert.rejects(join(setup.code, 'second'), { status: 403 }, 'used once');
    assert.equal(newSetupCode(b.db), null, 'none once a PC is on the board');
  } finally { await b.close(); }
});

/* another Windows account on the PC reaches loopback too, so the route takes the secret file */
test('the admin route takes the secret the board wrote beside its database, and backup writes its own folder alone', async () => {
  const dataDir = tempDir('askerdo-store-');
  const elsewhere = tempDir('askerdo-store-');
  const b = await startBoard({ dataDir });
  const call = (headers) => fetch(b.url + '/admin/backup', { method: 'POST', headers, body: JSON.stringify({ dir: elsewhere }) });
  try {
    assert.equal((await call({})).status, 403);
    assert.equal((await call({ 'x-askerdo-admin': 'guess' })).status, 403);
    const r = await call({ 'x-askerdo-admin': readFileSync(join(dataDir, 'admin-secret'), 'utf8') });
    assert.equal(r.status, 200);
    assert.ok(existsSync((await r.json()).result.file) && readdirSync(elsewhere).length === 0, 'the folder in the body is never written');
  } finally { await b.close(); }
});

test('the kit holds the Dockerfile and a compose file with the chosen port and zone on host folders, and refuses a folder in use', async () => {
  const { updateKit, writeKit } = await import('../server/kit.mjs');
  const dir = join(tempDir('askerdo-store-'), 'kit');
  writeKit(dir, { port: 18999, tz: 'Europe/Berlin' });
  assert.ok(existsSync(join(dir, 'server', 'Dockerfile')));
  const compose = readFileSync(join(dir, 'compose.yaml'), 'utf8');
  assert.match(compose, /"18999:18999"/);
  assert.match(compose, /TZ: Europe\/Berlin/);
  assert.doesNotMatch(compose.replace('${ASKERDO_NOTIFY_KEY:-}', ''), /\$\{|askerdo-key|command:/, 'the port and zone are written in, never read from the shell');
  const env = () => readFileSync(join(dir, '.env'), 'utf8');
  const keyIn = (t) => Buffer.from(/^ASKERDO_NOTIFY_KEY=(.+)$/m.exec(t)[1], 'base64').length;
  assert.equal(keyIn(env()), 32);
  assert.match(compose, /^ {6}ASKERDO_NOTIFY_KEY: /m, 'the container is handed the key');
  assert.match(compose, /\.\/data:\/data/);
  assert.doesNotMatch(compose, /^volumes:/m, 'no named volumes in a kit');
  const readme = readFileSync(join(dir, 'README.txt'), 'utf8');
  assert.match(readme, /askerdo:configure/);
  assert.match(readme, /not on this host:\n\n {2}node bin\/askerdo\.mjs join http:\/\/<this host>:18999 <code>/);
  assert.throws(() => writeKit(dir, { port: 17480 }));
  assert.match(readFileSync(join(dir, 'compose.yaml'), 'utf8'), /"18999:18999"/, 'the refused write left the kit alone');
  /* an update keeps the key there is, and gives a kit from before the key one, every other line as it was */
  const first = env();
  updateKit(dir);
  assert.equal(env(), first);
  const older = compose.replace(/^ +#[^\n]*\n +ASKERDO_NOTIFY_KEY: .*\n/m, '').replace('18999:18999', '20000:18999');
  writeFileSync(join(dir, 'compose.yaml'), older);
  writeFileSync(join(dir, '.env'), 'SHOP=poster');
  updateKit(dir);
  const now = readFileSync(join(dir, 'compose.yaml'), 'utf8');
  assert.match(now, /^ {6}ASKERDO_NOTIFY_KEY: \$\{ASKERDO_NOTIFY_KEY:-\}$/m);
  assert.equal(now.replace(/^ +ASKERDO_NOTIFY_KEY: .*\n/m, ''), older);
  assert.match(env(), /^SHOP=poster$/m);
  assert.equal(keyIn(env()), 32);
});
